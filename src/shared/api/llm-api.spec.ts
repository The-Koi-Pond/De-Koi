import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invokeTauri: vi.fn(),
}));

vi.mock("./tauri-client", () => ({
  invokeTauri: mocks.invokeTauri,
}));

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
