import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invokeTauri: vi.fn(),
  getStored: vi.fn(),
}));

vi.mock("./tauri-client", () => ({
  invokeTauri: mocks.invokeTauri,
}));

vi.mock("./storage-api", () => ({
  storageApi: { get: mocks.getStored },
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor(readonly onmessage: (event: unknown) => void) {}
  },
}));

import { LOCAL_SIDECAR_CONNECTION_ID } from "../../engine/contracts/types/sidecar";
import { remoteRuntimeTarget, streamRemoteLlm, type RuntimeTarget } from "./remote-runtime";

async function drain(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

beforeEach(() => {
  mocks.getStored.mockReset();
  mocks.getStored.mockResolvedValue(null);
});

describe("llmApi connection settings", () => {
  const connection = {
    id: "gemini",
    provider: "google",
    model: "gemini-3-pro",
    capabilities: { reasoning: true },
    useOwnSamplingSettings: true,
    defaultParameters: { reasoningEffort: "low", verbosity: "high", maxTokens: 4000 },
  };

  beforeEach(() => {
    mocks.invokeTauri.mockReset();
    mocks.invokeTauri.mockResolvedValue({ content: "{}" });
    mocks.getStored.mockResolvedValue(connection);
  });

  it("sends a direct call with the stored connection's absent settings added", async () => {
    const { llmApi } = await import("./llm-api");
    const messages = [{ role: "user" as const, content: "Plan." }];

    await llmApi.complete({ connectionId: "gemini", messages, parameters: { maxTokens: 8192, temperature: 0 } });

    expect(mocks.getStored).toHaveBeenCalledWith("connections", "gemini");
    expect(mocks.invokeTauri).toHaveBeenCalledWith(
      "llm_complete",
      {
        request: {
          connectionId: "gemini",
          messages,
          parameters: { maxTokens: 8192, temperature: 0, reasoningEffort: "low", verbosity: "high" },
        },
      },
      { timeoutMs: 300_000 },
    );
  });

  it("leaves already-resolved requests and the random pool alone", async () => {
    const { llmApi } = await import("./llm-api");
    const messages = [{ role: "user" as const, content: "Reply." }];

    await llmApi.complete({ connectionId: "gemini", messages, parameters: { maxTokens: 1 }, parametersResolved: true });
    await llmApi.complete({ connectionId: "random", messages });

    expect(mocks.getStored).not.toHaveBeenCalled();
    expect(mocks.invokeTauri).toHaveBeenNthCalledWith(
      1,
      "llm_complete",
      { request: { connectionId: "gemini", messages, parameters: { maxTokens: 1 } } },
      { timeoutMs: 300_000 },
    );
    expect(mocks.invokeTauri).toHaveBeenNthCalledWith(
      2,
      "llm_complete",
      { request: { connectionId: "random", messages } },
      { timeoutMs: 300_000 },
    );
  });

  it("sends the request unchanged, with a warning, when the connection lookup fails", async () => {
    mocks.getStored.mockRejectedValue(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { llmApi } = await import("./llm-api");
    const request = { connectionId: "gemini", messages: [{ role: "user" as const, content: "Plan." }] };

    await llmApi.complete(request);

    expect(mocks.invokeTauri).toHaveBeenCalledWith("llm_complete", { request }, { timeoutMs: 300_000 });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  const messages = [{ role: "user" as const, content: "Stream." }];
  // The native stream ends with a `done` event on its channel.
  type StreamArgs = { onEvent?: { onmessage(event: unknown): void } };
  const endNativeStreams = () =>
    mocks.invokeTauri.mockImplementation(async (_command: string, args: StreamArgs) =>
      args.onEvent?.onmessage({ type: "done" }),
    );
  const merged = {
    connectionId: "gemini",
    messages,
    parameters: { maxTokens: 10, reasoningEffort: "low", verbosity: "high" },
  };

  it("streams an embedded direct call with the inherited settings and without parametersResolved", async () => {
    endNativeStreams();
    const { llmApi } = await import("./llm-api");

    await drain(
      llmApi.stream({ connectionId: "gemini", messages, parameters: { maxTokens: 10 }, parametersResolved: false }),
    );

    expect(mocks.invokeTauri).toHaveBeenCalledWith("llm_stream_channel", {
      streamId: expect.any(String),
      request: merged,
      onEvent: expect.anything(),
    });
  });

  it("hands the remote stream the merged request", async () => {
    const target: RuntimeTarget = { baseUrl: "https://pond.example" };
    vi.mocked(remoteRuntimeTarget).mockReturnValueOnce(target);
    vi.mocked(streamRemoteLlm).mockImplementationOnce(async function* () {});
    const { llmApi } = await import("./llm-api");

    await drain(
      llmApi.stream({ connectionId: "gemini", messages, parameters: { maxTokens: 10 }, parametersResolved: false }),
    );

    expect(streamRemoteLlm).toHaveBeenCalledWith(expect.any(String), merged, target, undefined);
    expect(mocks.invokeTauri).not.toHaveBeenCalled();
  });

  it("skips the lookup for the local sidecar", async () => {
    endNativeStreams();
    const { llmApi } = await import("./llm-api");

    await drain(llmApi.stream({ connectionId: LOCAL_SIDECAR_CONNECTION_ID, messages }));

    expect(mocks.getStored).not.toHaveBeenCalled();
    expect(mocks.invokeTauri).toHaveBeenCalledWith("llm_stream_channel", {
      streamId: expect.any(String),
      request: { connectionId: LOCAL_SIDECAR_CONNECTION_ID, messages },
      onEvent: expect.anything(),
    });
  });
});

vi.mock("./remote-runtime", () => ({
  cancelRemoteLlmStream: vi.fn(),
  remoteRuntimeTarget: vi.fn(() => null),
  streamRemoteLlm: vi.fn(),
}));

describe("llmApi finite completion", () => {
  beforeEach(() => {
    mocks.invokeTauri.mockReset();
  });

  it("allows summary-style completions five minutes on remote runtimes", async () => {
    mocks.invokeTauri.mockResolvedValue({ content: "summary" });
    const { llmApi } = await import("./llm-api");

    await expect(
      llmApi.complete({ connectionId: "nanogpt", messages: [{ role: "user", content: "Summarize this." }] }),
    ).resolves.toBe("summary");

    expect(mocks.invokeTauri).toHaveBeenCalledWith(
      "llm_complete",
      { request: { connectionId: "nanogpt", messages: [{ role: "user", content: "Summarize this." }] } },
      { timeoutMs: 300_000 },
    );
  });
});

describe("llmApi completion cancellation", () => {
  const request = { connectionId: "writer", messages: [{ role: "user" as const, content: "Coach me." }] };

  beforeEach(() => {
    mocks.invokeTauri.mockReset();
  });

  it("ignores the signal unless the caller opts in", async () => {
    let answer: (value: unknown) => void = () => {};
    mocks.invokeTauri.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { llmApi } = await import("./llm-api");
    const controller = new AbortController();

    const pending = llmApi.complete(request, controller.signal);
    await vi.waitFor(() => expect(mocks.invokeTauri).toHaveBeenCalled());
    controller.abort();
    answer({ content: "finished anyway" });

    await expect(pending).resolves.toBe("finished anyway");
    expect(mocks.invokeTauri).toHaveBeenCalledTimes(1);
    expect(mocks.invokeTauri).toHaveBeenCalledWith("llm_complete", { request }, { timeoutMs: 300_000 });
  });

  it("cancels an opted-in call through llm_stream_cancel with its cancel id", async () => {
    mocks.invokeTauri.mockImplementation((command: string) =>
      command === "llm_complete" ? new Promise(() => {}) : Promise.resolve({ cancelled: true }),
    );
    const { llmApi } = await import("./llm-api");
    const controller = new AbortController();

    const pending = llmApi.complete(request, controller.signal, { cancelOnAbort: true });
    await vi.waitFor(() => expect(mocks.invokeTauri).toHaveBeenCalled());
    const [, args, options] = mocks.invokeTauri.mock.calls[0]!;
    const cancelId = (args as { cancelId?: unknown }).cancelId;
    expect(typeof cancelId).toBe("string");
    expect(args).toEqual({ request, cancelId });
    // The remote runtime also aborts its HTTP request with the signal.
    expect(options).toEqual({ timeoutMs: 300_000, signal: controller.signal });

    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invokeTauri).toHaveBeenCalledWith("llm_stream_cancel", { streamId: cancelId });
  });

  it("does not start an opted-in call whose signal already aborted", async () => {
    const { llmApi } = await import("./llm-api");
    const controller = new AbortController();
    controller.abort();

    await expect(llmApi.complete(request, controller.signal, { cancelOnAbort: true })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mocks.invokeTauri).not.toHaveBeenCalled();
  });
});
