// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { nextFanficWrite } from "./use-fanfic";

const runner = vi.hoisted(() => ({ jobs: [] as unknown[] }));
vi.mock("../../../../shared/api/generation-runner-api", () => ({
  generationRunnerAvailable: async () => true,
  generationRunnerApi: { list: async () => runner.jobs, cancel: async () => undefined },
}));

describe("fanfic writes followed on the hosted runner", () => {
  it("keeps the notes and kind fields of the job, so Retry rewrites with the same notes", async () => {
    runner.jobs = [
      {
        id: "job-1",
        chatId: "fic-1",
        status: "running",
        startedAt: 1,
        finishedAt: null,
        input: { fanficKind: "revise", regenerateMessageId: "m1", replacesVersion: 1, notes: "Snarkier." },
      },
    ];

    await expect(nextFanficWrite("fic-1", false, { kind: "revise" }, null)).resolves.toEqual({
      kind: "revise",
      messageId: "m1",
      replacesVersion: 1,
      notes: "Snarkier.",
      runnerJobId: "job-1",
    });
  });
});
