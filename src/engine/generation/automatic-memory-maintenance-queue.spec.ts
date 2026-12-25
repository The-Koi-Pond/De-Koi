import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StorageEntity, StorageGateway } from "../capabilities/storage";
import type { MemoryMaintenanceGateway } from "../capabilities/memory-maintenance";
import type {
  MemoryCleanupProposal,
  MemoryCleanupSource,
  MemoryCleanupTarget,
} from "../contracts/types/memory-maintenance";
import { beginForegroundGeneration } from "./background-generation-coordinator";
import { ModelRouteError } from "./model-routing";

const analyzeMemoryCleanup = vi.hoisted(() => vi.fn());
const analyzeAutomaticMemoryClarity = vi.hoisted(() => vi.fn());
vi.mock("./memory-cleanup", () => ({ analyzeMemoryCleanup }));
vi.mock("./memory-clarity", () => ({ analyzeAutomaticMemoryClarity }));

import {
  cancelAutomaticMemoryMaintenanceQueueProcessing,
  enqueueAutomaticMemoryMaintenanceTarget,
  loadAutomaticMemoryMaintenanceSources,
  processAutomaticMemoryMaintenanceQueue,
  scheduleAutomaticMemoryMaintenanceQueueProcessing,
} from "./automatic-memory-maintenance-queue";

const target: MemoryCleanupTarget = { store: "chat", scope: { kind: "chat", id: "chat-1" } };

function source(
  id: string,
  content = `Memory ${id}`,
): MemoryCleanupSource & { chatId: string; scopeType: "chat"; scopeId: string } {
  return {
    id,
    chatId: "chat-1",
    scopeType: "chat",
    scopeId: "chat-1",
    scope: target.scope,
    content,
    kind: "manual",
    status: "active",
    origin: "manual",
    confidence: null,
    messageIds: [],
    sourceChatIds: [],
    createdAt: "2026-07-30T10:00:00.000Z",
    updatedAt: "2026-07-30T10:00:00.000Z",
    pinned: false,
    userEdited: true,
    automaticLineage: false,
  };
}

function proposal(id: string, type: MemoryCleanupProposal["type"], sourceIds = ["one"]): MemoryCleanupProposal {
  return {
    id,
    type,
    sourceIds,
    expected: Object.fromEntries(
      sourceIds.map((sourceId) => [
        sourceId,
        {
          content: `Memory ${sourceId}`,
          status: "active",
          updatedAt: "2026-07-30T10:00:00.000Z",
          pinned: false,
          userEdited: true,
        },
      ]),
    ),
    ...(type === "combine" ? { replacement: { content: "Combined", kind: "manual" } } : {}),
    reason:
      type === "discard"
        ? "Low-value memory"
        : type === "conflict"
          ? "Possible conflict"
          : type === "keep_one"
            ? "Repeated fact"
            : "Overlapping memories",
    selected: false,
    estimatedTokensBefore: 4,
    estimatedTokensAfter: type === "discard" ? 0 : 2,
  };
}

function preview(proposals: MemoryCleanupProposal[]) {
  return {
    version: 1 as const,
    scope: target.scope,
    proposals,
    beforeCount: 2,
    afterCount: 1,
    estimatedTokensBefore: 4,
    estimatedTokensAfter: 2,
    deferredCandidateCount: 0,
  };
}

function harness(
  options: {
    sources?: MemoryCleanupSource[][];
    canonicalSources?: Array<Record<string, unknown>>[];
    target?: MemoryCleanupTarget;
    totalPasses?: number;
    applyError?: unknown;
  } = {},
) {
  const jobTarget = options.target ?? target;
  const jobs = new Map<string, Record<string, unknown>>([
    [
      "job-1",
      {
        id: "job-1",
        target: jobTarget,
        targetKey: `${jobTarget.store}:${jobTarget.scope.kind}:${jobTarget.scope.id}`,
        status: "pending",
        attempts: 0,
        maxAttempts: 3,
        totalPasses: options.totalPasses ?? 0,
        recentFingerprints: [],
        nextAttemptAt: "2026-07-30T10:00:00.000Z",
        createdAt: "2026-07-30T10:00:00.000Z",
        updatedAt: "2026-07-30T10:00:00.000Z",
      },
    ],
  ]);
  const sourcePages = options.sources ?? [[source("one"), source("two")], []];
  let sourceIndex = 0;
  const canonicalSourcePages = options.canonicalSources ?? [];
  let canonicalSourceIndex = 0;
  let maintenanceLease: { workerId: string; leaseId: string } | null = null;
  const storage = {
    list: vi.fn(async (entity: string) => (entity === "memory-maintenance-jobs" ? [...jobs.values()] : [])),
    get: vi.fn(async (_entity: string, id: string) => jobs.get(id) ?? null),
    update: vi.fn(async (_entity: string, id: string, patch: Record<string, unknown>) => {
      const updated = { ...jobs.get(id), ...patch };
      jobs.set(id, updated);
      return updated;
    }),
    create: vi.fn(async (_entity: string, value: Record<string, unknown>) => {
      jobs.set(String(value.id), value);
      return value;
    }),
    listChatMemories: vi.fn(async () => sourcePages[Math.min(sourceIndex++, sourcePages.length - 1)]),
    queryMemories: vi.fn(
      async () => canonicalSourcePages[Math.min(canonicalSourceIndex++, canonicalSourcePages.length - 1)] ?? [],
    ),
  } as unknown as StorageGateway;
  const maintenance = {
    acquireWorker: vi.fn(async (workerId: string, leaseId?: string) => {
      if (leaseId) {
        return maintenanceLease?.workerId === workerId && maintenanceLease.leaseId === leaseId ? leaseId : null;
      }
      if (maintenanceLease) return null;
      const acquiredLeaseId = `lease-${workerId}`;
      maintenanceLease = { workerId, leaseId: acquiredLeaseId };
      return acquiredLeaseId;
    }),
    releaseWorker: vi.fn(async (workerId: string, leaseId: string) => {
      if (maintenanceLease?.workerId === workerId && maintenanceLease.leaseId === leaseId) maintenanceLease = null;
    }),
    updateJob: vi.fn(async (leaseId: string, id: string, patch: Record<string, unknown>) => {
      if (maintenanceLease?.leaseId !== leaseId) {
        throw { code: "memory_maintenance_lease_lost" };
      }
      const updated = { ...jobs.get(id), ...patch };
      jobs.set(id, updated);
      return updated;
    }),
    apply: options.applyError
      ? vi.fn(async () => {
          throw options.applyError;
        })
      : vi.fn(async () => ({
          batchId: "batch-1",
          combined: 1,
          clarified: 0,
          discarded: 1,
          superseded: 2,
          created: 1,
        })),
    undo: vi.fn(),
  } as unknown as MemoryMaintenanceGateway;
  return {
    jobs,
    storage,
    maintenance,
    forceMaintenanceLeaseOwner: (workerId: string) => {
      maintenanceLease = { workerId, leaseId: `lease-${workerId}` };
    },
    dependencies: {
      storage,
      maintenance,
      llm: { generate: vi.fn() } as never,
      resolveConnectionId: vi.fn(async () => "connection-1"),
    },
  };
}

describe("automatic memory maintenance queue", () => {
  beforeEach(() => {
    analyzeMemoryCleanup.mockReset();
    analyzeAutomaticMemoryClarity.mockReset();
    analyzeAutomaticMemoryClarity.mockResolvedValue({ proposals: [], reviewedFingerprints: [] });
  });

  it("automatically applies every actionable proposal but never a conflict", async () => {
    const test = harness();
    analyzeMemoryCleanup.mockResolvedValue(
      preview([
        proposal("discard", "discard"),
        proposal("keep", "keep_one", ["two"]),
        proposal("combine", "combine", ["one", "two"]),
        proposal("conflict", "conflict", ["one", "two"]),
      ]),
    );

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
    });

    expect(result.applied).toBe(1);
    const request = vi.mocked(test.maintenance.apply).mock.calls[0]?.[0];
    expect(request?.version).toBe(2);
    expect(request?.proposals.map((entry) => [entry.id, entry.selected])).toEqual([
      ["discard", true],
      ["keep", true],
      ["combine", true],
    ]);
  });

  it("waits a lease heartbeat before retrying while another runtime holds the lease", async () => {
    vi.useFakeTimers();
    const test = harness();
    try {
      test.forceMaintenanceLeaseOwner("other-runtime");

      scheduleAutomaticMemoryMaintenanceQueueProcessing(test.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(29_999);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(2);
    } finally {
      cancelAutomaticMemoryMaintenanceQueueProcessing(test.storage);
      vi.useRealTimers();
    }
  });

  it("backs off and warns when acquiring the maintenance lease fails", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const test = harness();
    try {
      vi.mocked(test.maintenance.acquireWorker).mockRejectedValue(
        new Error("Unhandled browser-harness command: memory_maintenance_worker_acquire"),
      );

      scheduleAutomaticMemoryMaintenanceQueueProcessing(test.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("[memory-maintenance] pass failed; retrying in 60s", expect.any(Error));

      await vi.advanceTimersByTimeAsync(59_999);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(2);
    } finally {
      cancelAutomaticMemoryMaintenanceQueueProcessing(test.storage);
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not let wakeups during a failed pass or its backoff start a pass early", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const test = harness();
    try {
      let rejectAcquire: (error: Error) => void = () => {};
      vi.mocked(test.maintenance.acquireWorker)
        .mockImplementationOnce(
          () =>
            new Promise<string | null>((_resolve, reject) => {
              rejectAcquire = reject;
            }),
        )
        .mockRejectedValue(new Error("Unhandled browser-harness command: memory_maintenance_worker_acquire"));

      scheduleAutomaticMemoryMaintenanceQueueProcessing(test.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      // A wakeup while the pass is still waiting on the lease queues a rerun.
      scheduleAutomaticMemoryMaintenanceQueueProcessing(test.dependencies);
      rejectAcquire(new Error("Unhandled browser-harness command: memory_maintenance_worker_acquire"));
      await vi.advanceTimersByTimeAsync(0);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);

      // More wakeups inside the backoff window wait for it too.
      await vi.advanceTimersByTimeAsync(10_000);
      scheduleAutomaticMemoryMaintenanceQueueProcessing(test.dependencies);
      await vi.advanceTimersByTimeAsync(49_999);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(2);
    } finally {
      cancelAutomaticMemoryMaintenanceQueueProcessing(test.storage);
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("lets only one runtime process the durable maintenance queue", async () => {
    const repeatedSources = [source("one"), source("two")];
    const test = harness({ sources: [repeatedSources, repeatedSources, []] });
    let releaseAnalysis = () => {};
    const analysisBlocked = new Promise<void>((resolve) => {
      releaseAnalysis = resolve;
    });
    let analysisCalls = 0;
    analyzeMemoryCleanup.mockImplementation(async () => {
      analysisCalls += 1;
      if (analysisCalls === 1) await analysisBlocked;
      return preview([]);
    });

    const first = processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
      workerId: "browser-a",
    } as never);
    await vi.waitFor(() => expect(analyzeMemoryCleanup).toHaveBeenCalledOnce());
    const second = processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
      workerId: "browser-b",
    } as never);

    await second;
    expect(analyzeMemoryCleanup).toHaveBeenCalledOnce();
    releaseAnalysis();
    await first;
  });

  it("stops an active analysis when another runtime takes over the worker lease", async () => {
    const test = harness({ sources: [[source("one"), source("two")]] });
    analyzeMemoryCleanup.mockImplementation(async ({ signal }) => {
      await new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return preview([]);
    });

    const processing = processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
      workerId: "browser-a",
      leaseHeartbeatMs: 5,
    } as never);
    await vi.waitFor(() => expect(analyzeMemoryCleanup).toHaveBeenCalledOnce());
    test.forceMaintenanceLeaseOwner("browser-b");

    const result = await processing;

    expect(test.maintenance.apply).not.toHaveBeenCalled();
    expect(result.retryable).toBe(0);
    expect(test.jobs.get("job-1")?.status).toBe("processing");
    // Reported like a denied lease, so a queued rerun waits a lease heartbeat.
    expect(result.leaseDenied).toBe(true);
  });

  it("reports a lease lost before an early return as denied", async () => {
    const test = harness();
    // A provider cooldown makes the pass return right after its job scan.
    test.jobs.set("job-1", {
      ...test.jobs.get("job-1"),
      status: "retryable",
      lastErrorCode: "provider_unavailable",
      nextAttemptAt: "2026-07-30T11:00:00.000Z",
    });
    let releaseScan = () => {};
    const scanHeld = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    const list = vi.mocked(test.storage.list);
    const listJobs = list.getMockImplementation()!;
    list.mockImplementation(async (entity: StorageEntity) => {
      await scanHeld;
      return listJobs(entity);
    });

    const processing = processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
      workerId: "browser-a",
      leaseHeartbeatMs: 5,
    } as never);
    await vi.waitFor(() => expect(test.maintenance.acquireWorker).toHaveBeenCalledTimes(1));
    test.forceMaintenanceLeaseOwner("browser-b");
    await vi.waitFor(() => expect(vi.mocked(test.maintenance.acquireWorker).mock.calls.length).toBeGreaterThan(1));
    releaseScan();

    const result = await processing;
    expect(result.processed).toBe(0);
    expect(result.leaseDenied).toBe(true);
  });

  it("analyzes manual pinned edited imported corrected and command sources", async () => {
    const origins: MemoryCleanupSource["origin"][] = [
      "manual",
      "manual",
      "automatic",
      "imported",
      "correction",
      "command",
    ];
    const sources = origins.map((origin, index) => ({
      ...source(String(index)),
      memoryKind:
        origin === "imported" || origin === "correction" || origin === "command"
          ? origin
          : origin === "manual"
            ? "manual"
            : "transcript",
      source:
        origin === "command"
          ? "connected_command"
          : origin === "correction"
            ? "correction"
            : origin === "manual"
              ? "manual"
              : "automatic",
      messageIds: origin === "automatic" ? ["message-1"] : [],
      pinned: index === 1,
      status: index === 1 ? ("pinned" as const) : ("active" as const),
      userEdited: index === 2,
    }));
    const test = harness({ sources: [sources] });
    analyzeMemoryCleanup.mockResolvedValue(preview([]));

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    const analyzed = analyzeMemoryCleanup.mock.calls[0]?.[0].sources as MemoryCleanupSource[];
    expect(analyzed.map((entry) => entry.id)).toEqual(sources.map((entry) => entry.id));
    expect(analyzed.map((entry) => entry.origin)).toEqual(origins);
    expect(analyzed[1]).toMatchObject({ pinned: true, status: "pinned" });
    expect(analyzed[2]).toMatchObject({ userEdited: true });
    expect(test.jobs.get("job-1")?.status).toBe("completed");
  });

  it("retries stale target-aware apply without changing through a fallback", async () => {
    const error = Object.assign(new Error("Some memories changed after this cleanup preview was created"), {
      code: "invalid_input",
    });
    const test = harness({ applyError: error });
    analyzeMemoryCleanup.mockResolvedValue(preview([proposal("discard", "discard")]));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(result.retryable).toBe(1);
    expect(test.maintenance.apply).toHaveBeenCalledOnce();
    expect(test.jobs.get("job-1")).toMatchObject({ status: "retryable", lastErrorCode: "stale_state" });
  });

  it("fails a repeated source fingerprint instead of looping", async () => {
    const repeated = [source("one"), source("two")];
    const test = harness({ sources: [repeated, repeated] });
    analyzeMemoryCleanup.mockResolvedValue(preview([proposal("combine", "combine", ["one", "two"])]));

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(test.maintenance.apply).toHaveBeenCalledOnce();
    expect(test.jobs.get("job-1")).toMatchObject({
      status: "failed",
      lastErrorCode: "maintenance_oscillation",
    });
  });

  it("does not start unattended work while foreground generation is active", async () => {
    const test = harness();
    beginForegroundGeneration(test.storage);
    analyzeMemoryCleanup.mockResolvedValue(preview([]));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);
    expect(result.processed).toBe(0);
    expect(analyzeMemoryCleanup).not.toHaveBeenCalled();
  });

  it("interrupts active provider work and returns the job to pending when foreground generation starts", async () => {
    const test = harness({ sources: [[source("one"), source("two")]] });
    let observedSignal: AbortSignal | undefined;
    let unblockAnalysis = () => {};
    analyzeMemoryCleanup.mockImplementation(async ({ signal }) => {
      observedSignal = signal;
      await new Promise<void>((resolve) => {
        unblockAnalysis = resolve;
        signal?.addEventListener("abort", resolve, { once: true });
      });
      if (signal?.aborted) throw signal.reason;
      return preview([]);
    });

    const processing = processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
    });
    await vi.waitFor(() => expect(analyzeMemoryCleanup).toHaveBeenCalledOnce());
    const releaseForeground = beginForegroundGeneration(test.storage);

    let result;
    try {
      await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true), { timeout: 100 });
    } finally {
      unblockAnalysis();
      result = await processing;
      releaseForeground();
    }

    expect(test.maintenance.apply).not.toHaveBeenCalled();
    expect(result).toMatchObject({ retryable: 0, failed: 0, applied: 0 });
    expect(test.jobs.get("job-1")).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("retries malformed analysis without applying anything", async () => {
    const test = harness();
    analyzeMemoryCleanup.mockResolvedValue({});

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(result.retryable).toBe(1);
    expect(test.maintenance.apply).not.toHaveBeenCalled();
    expect(test.jobs.get("job-1")?.status).toBe("retryable");
  });

  it("fails once without retrying an explicit provider configuration error", async () => {
    const test = harness();
    analyzeMemoryCleanup.mockRejectedValue(new Error("Provider returned HTTP 401: invalid API key"));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(result).toMatchObject({ failed: 1, retryable: 0 });
    expect(test.jobs.get("job-1")).toMatchObject({
      status: "failed",
      attempts: 1,
      nextAttemptAt: null,
      lastErrorCode: "configuration_error",
    });
  });

  it("fails once with the helper-route copy when the memory route is broken", async () => {
    const test = harness();
    test.dependencies.resolveConnectionId.mockRejectedValue(new ModelRouteError("memory", "gone", "missing", "gone"));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(analyzeMemoryCleanup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ failed: 1, retryable: 0 });
    expect(test.jobs.get("job-1")).toMatchObject({
      status: "failed",
      attempts: 1,
      nextAttemptAt: null,
      lastErrorCode: "route_unavailable",
      lastError: expect.stringContaining("Connections → Helper Models"),
    });
  });

  it("pauses the queue after a transient provider outage instead of trying every pending job", async () => {
    const test = harness();
    const secondTarget: MemoryCleanupTarget = { store: "chat", scope: { kind: "chat", id: "chat-2" } };
    test.jobs.set("job-2", {
      id: "job-2",
      target: secondTarget,
      targetKey: "chat:chat:chat-2",
      status: "pending",
      attempts: 0,
      maxAttempts: 3,
      totalPasses: 0,
      recentFingerprints: [],
      nextAttemptAt: "2026-07-30T10:00:00.000Z",
      createdAt: "2026-07-30T10:00:01.000Z",
      updatedAt: "2026-07-30T10:00:01.000Z",
    });
    analyzeMemoryCleanup.mockRejectedValue(new Error("provider host did not resolve"));

    const failedPass = await processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
    });

    expect(failedPass).toMatchObject({ processed: 1, retryable: 1, failed: 0 });
    expect(analyzeMemoryCleanup).toHaveBeenCalledOnce();
    expect(test.jobs.get("job-1")).toMatchObject({
      status: "retryable",
      attempts: 1,
      nextAttemptAt: "2026-07-30T10:02:00.000Z",
      lastErrorCode: "provider_unavailable",
    });
    expect(test.jobs.get("job-2")).toMatchObject({ status: "pending", attempts: 0 });

    const cooldownPass = await processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:30.000Z",
    });

    expect(cooldownPass.processed).toBe(0);
    expect(analyzeMemoryCleanup).toHaveBeenCalledOnce();
    expect(test.jobs.get("job-2")).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("keeps transient provider outages retryable after the ordinary attempt limit", async () => {
    const test = harness();
    test.jobs.get("job-1")!.attempts = 2;
    analyzeMemoryCleanup.mockRejectedValue(new Error("provider host did not resolve"));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies, {
      now: "2026-07-30T10:01:00.000Z",
    });

    expect(result).toMatchObject({ retryable: 1, failed: 0 });
    expect(test.jobs.get("job-1")).toMatchObject({
      status: "retryable",
      attempts: 3,
      nextAttemptAt: "2026-07-30T10:31:00.000Z",
      lastErrorCode: "provider_unavailable",
    });
  });

  it("does not undo user suppression during startup discovery", async () => {
    const test = harness();
    test.jobs.clear();
    test.jobs.set("memory-maintenance-a12701b1", {
      id: "memory-maintenance-a12701b1",
      target,
      targetKey: "chat:chat:chat-1",
      status: "suppressed",
      trigger: "undo",
    });

    const job = await enqueueAutomaticMemoryMaintenanceTarget(test.storage, target);

    expect(job.status).toBe("suppressed");
    expect(test.storage.update).not.toHaveBeenCalled();
  });

  it("keeps chat and scene sources separate while discovering the scene target", async () => {
    const chatSource = source("chat-memory");
    const sceneSource = {
      ...source("scene-memory"),
      scope: { kind: "scene" as const, id: "scene-1" },
      scopeType: "scene" as const,
      scopeId: "scene-1",
    };
    const test = harness({ sources: [[chatSource, sceneSource]] });

    const loaded = await loadAutomaticMemoryMaintenanceSources(test.storage, target);

    expect(loaded.map((entry) => entry.id)).toEqual(["chat-memory"]);
    expect([...test.jobs.values()].map((job) => job.targetKey)).toContain("chat:scene:chat-1");
  });

  it("loads and applies canonical targets without mixing in chat storage", async () => {
    const canonicalTarget: MemoryCleanupTarget = {
      store: "canonical",
      scope: { kind: "character", id: "char-1" },
    };
    const canonicalRow = {
      id: "canonical-1",
      kind: "fact",
      status: "active",
      scope: canonicalTarget.scope,
      content: "Mira owns a brass key.",
      confidence: 0.9,
      provenance: { messageIds: ["message-1"], characterId: "char-1" },
      tags: ["automatic"],
      payload: { automatic: true },
      createdAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
    };
    const test = harness({
      target: canonicalTarget,
      canonicalSources: [[canonicalRow], []],
    });
    analyzeMemoryCleanup.mockResolvedValue(
      preview([
        {
          ...proposal("discard-canonical", "discard", ["canonical-1"]),
          expected: {
            "canonical-1": {
              content: canonicalRow.content,
              status: "active",
              updatedAt: canonicalRow.updatedAt,
              pinned: false,
              userEdited: false,
            },
          },
        },
      ]),
    );

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(test.storage.queryMemories).toHaveBeenCalled();
    expect(test.storage.listChatMemories).not.toHaveBeenCalled();
    expect(test.maintenance.apply).toHaveBeenCalledWith(
      expect.objectContaining({ version: 2, target: canonicalTarget }),
      expect.any(String),
    );
  });

  it("applies canonical clarity before ordinary cleanup and never consolidates the clarified source in that pass", async () => {
    const canonicalTarget: MemoryCleanupTarget = {
      store: "canonical",
      scope: { kind: "character", id: "char-1" },
    };
    const vague = {
      id: "vague",
      kind: "fact",
      status: "active",
      scope: canonicalTarget.scope,
      content: "He does not want to talk about it.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["message-1"], characterId: "char-1" },
      tags: ["automatic"],
      payload: { automatic: true },
      createdAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
    };
    const clear = { ...vague, id: "clear", content: "Pierrot keeps the brass key." };
    const test = harness({
      target: canonicalTarget,
      canonicalSources: [[vague, clear], [clear]],
    });
    const clarify = {
      ...proposal("clarify-vague", "combine", ["vague"]),
      type: "clarify" as const,
      expected: {
        vague: {
          content: vague.content,
          status: "active" as const,
          updatedAt: vague.updatedAt,
          pinned: false,
          userEdited: false,
        },
      },
      replacement: { content: "Pierrot avoids discussing the circus accident.", kind: "fact" },
      reason: "Context clarification" as const,
      selected: true,
    };
    analyzeAutomaticMemoryClarity
      .mockResolvedValueOnce({ proposals: [clarify], reviewedFingerprints: ["clarity-vague"] })
      .mockResolvedValue({ proposals: [], reviewedFingerprints: [] });
    analyzeMemoryCleanup.mockResolvedValue(preview([]));

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(test.maintenance.apply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(test.maintenance.apply).mock.calls[0]?.[0].proposals).toEqual([clarify]);
    expect(analyzeMemoryCleanup).toHaveBeenCalledTimes(1);
    expect(analyzeMemoryCleanup.mock.calls[0]?.[0].sources.map((entry: MemoryCleanupSource) => entry.id)).toEqual([
      "clear",
    ]);
  });

  it("keeps bounded clarity fingerprints through completion and unchanged re-enqueue", async () => {
    const canonicalTarget: MemoryCleanupTarget = {
      store: "canonical",
      scope: { kind: "character", id: "char-1" },
    };
    const canonicalRow = {
      id: "vague",
      kind: "fact",
      status: "active",
      scope: canonicalTarget.scope,
      content: "He does not want to talk about it.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["message-1"], characterId: "char-1" },
      tags: ["automatic"],
      payload: { automatic: true },
      createdAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
    };
    const test = harness({ target: canonicalTarget, canonicalSources: [[canonicalRow]] });
    const returned = Array.from({ length: 520 }, (_, index) => `clarity-${index}`);
    analyzeAutomaticMemoryClarity.mockResolvedValue({ proposals: [], reviewedFingerprints: returned });
    analyzeMemoryCleanup.mockResolvedValue(preview([]));

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);
    const completed = test.jobs.get("job-1");
    expect(completed?.status).toBe("completed");
    expect(completed?.clarityReviewedFingerprints).toEqual(returned.slice(-512));

    test.jobs.clear();
    const seeded = await enqueueAutomaticMemoryMaintenanceTarget(test.storage, canonicalTarget);
    test.jobs.set(String(seeded.id), {
      ...seeded,
      status: "completed",
      clarityReviewedFingerprints: returned.slice(-512),
    });
    await enqueueAutomaticMemoryMaintenanceTarget(test.storage, canonicalTarget);
    expect(test.jobs.get(String(seeded.id))?.clarityReviewedFingerprints).toEqual(returned.slice(-512));
  });

  it("passes existing clarity fingerprints back to analysis and retries provider failures", async () => {
    const canonicalTarget: MemoryCleanupTarget = {
      store: "canonical",
      scope: { kind: "character", id: "char-1" },
    };
    const canonicalRow = {
      id: "vague",
      kind: "fact",
      status: "active",
      scope: canonicalTarget.scope,
      content: "He does not want to talk about it.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["message-1"], characterId: "char-1" },
      tags: ["automatic"],
      payload: { automatic: true },
      createdAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
    };
    const test = harness({ target: canonicalTarget, canonicalSources: [[canonicalRow]] });
    test.jobs.get("job-1")!.clarityReviewedFingerprints = ["existing"];
    analyzeAutomaticMemoryClarity.mockRejectedValue(new Error("clarity provider unavailable"));

    const result = await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(analyzeAutomaticMemoryClarity.mock.calls[0]?.[0].alreadyReviewed).toEqual(new Set(["existing"]));
    expect(result.retryable).toBe(1);
    expect(test.maintenance.apply).not.toHaveBeenCalled();
    expect(test.jobs.get("job-1")?.status).toBe("retryable");
  });

  it("loads canonical memories with epistemicPolicyVersion 1 and partitions cleanup by knowledge holder", async () => {
    const canonicalTarget: MemoryCleanupTarget = {
      store: "canonical",
      scope: { kind: "chat", id: "chat-1" },
    };
    const makeRow = (id: string, content: string) => ({
      id,
      kind: "fact",
      status: "active",
      scope: canonicalTarget.scope,
      content,
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["message-1"] },
      tags: ["automatic"],
      payload: { automatic: true },
      createdAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
    });
    const rows = [
      makeRow("alice-secret", "Alice hid the key in the cellar."),
      makeRow("bob-secret", "Bob stole the crown."),
      makeRow("public-fact", "The festival begins at dusk."),
    ];
    const test = harness({ target: canonicalTarget, canonicalSources: [rows, []] });
    test.storage.queryKnowledgeEdges = vi.fn(async () => [
      {
        id: "edge-alice",
        memoryId: "alice-secret",
        holder: { kind: "character" as const, id: "alice" },
        stance: "knows" as const,
        status: "active" as const,
        provenance: [],
        createdAt: "2026-07-30T10:00:00.000Z",
        updatedAt: "2026-07-30T10:00:00.000Z",
      },
      {
        id: "edge-bob",
        memoryId: "bob-secret",
        holder: { kind: "character" as const, id: "bob" },
        stance: "knows" as const,
        status: "active" as const,
        provenance: [],
        createdAt: "2026-07-30T10:00:00.000Z",
        updatedAt: "2026-07-30T10:00:00.000Z",
      },
    ]);
    analyzeMemoryCleanup.mockResolvedValue(preview([]));

    await processAutomaticMemoryMaintenanceQueue(test.dependencies);

    expect(test.storage.queryMemories).toHaveBeenCalledWith(expect.objectContaining({ epistemicPolicyVersion: 1 }));
    const analyzedIdGroups = analyzeMemoryCleanup.mock.calls.map((call) =>
      (call[0].sources as MemoryCleanupSource[]).map((entry) => entry.id),
    );
    expect(analyzedIdGroups).toEqual([["alice-secret"], ["bob-secret"], ["public-fact"]]);
  });
});
