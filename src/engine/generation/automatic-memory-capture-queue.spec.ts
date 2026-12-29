import { describe, expect, it, vi } from "vitest";

import type { LlmGateway } from "../capabilities/llm";
import type {
  ChatMemoryCapturePreview,
  CommitChatMemoryCaptureInput,
  RefreshChatMemoriesOptions,
  StorageEntity,
  StorageGateway,
} from "../capabilities/storage";
import type { JsonRecord } from "./runtime-records";
import {
  beginForegroundGeneration,
  enqueueAndScheduleAutomaticMemoryCapture,
  enqueueAutomaticMemoryCaptureJob,
  processAutomaticMemoryCaptureQueue,
  scheduleAutomaticMemoryCaptureQueueProcessing,
} from "./automatic-memory-capture-queue";
import {
  subscribeAutomaticMemoryCaptureCompletions,
  subscribeAutomaticMemoryCaptureStatuses,
} from "./automatic-memory-capture-events";
import type { CharacterMemoryScopeCharacter } from "./character-memory-scope";
import { buildCanonicalMemoryContext } from "./canonical-memory-context";
import { legacyMemoryId } from "./deterministic-memory-id";

function message(id: string, role: string, content: string): JsonRecord {
  return {
    id,
    chatId: "chat-1",
    role,
    content,
    characterId: role === "assistant" ? "char-1" : null,
    createdAt: `2026-01-01T00:0${id.endsWith("1") ? 1 : 2}:00.000Z`,
  };
}

function isValueReviewRequest(request: { messages: Array<{ content: string }> }): boolean {
  return request.messages.some((entry) => entry.content.includes("memory_cleanup_value_review"));
}

function passingValueReviewLlm(
  extraction: LlmGateway["complete"] = async () => JSON.stringify({ memories: [] }),
): LlmGateway {
  return {
    async complete(request, signal) {
      if (isValueReviewRequest(request)) return JSON.stringify({ proposals: [] });
      return extraction(request, signal);
    },
    async *stream() {
      yield { type: "done" };
    },
    async listModels() {
      return [];
    },
  };
}

function queueStorage(
  options: {
    refreshFailures?: number;
    characters?: CharacterMemoryScopeCharacter[];
    chat?: JsonRecord;
    persona?: JsonRecord | null;
    connections?: JsonRecord[];
    modelRouting?: unknown;
  } = {},
) {
  const jobs = new Map<string, JsonRecord>();
  const canonicalMemories = new Map<string, JsonRecord>();
  const messages = new Map<string, JsonRecord>([
    ["user-1", message("user-1", "user", "My cat's name is Miso.")],
    ["assistant-1", message("assistant-1", "assistant", "Oh, that's interesting. I don't have pets.")],
  ]);
  const refreshCalls: Array<{ chatId: string; options?: RefreshChatMemoriesOptions }> = [];
  const previewCalls: Array<{ chatId: string; sourceMessageIds: string[] }> = [];
  const commitCalls: CommitChatMemoryCaptureInput[] = [];
  const releaseCalls: Array<{ workerId: string; leaseId: string }> = [];
  const knowledgeEdgeCalls: unknown[][] = [];
  let refreshFailures = options.refreshFailures ?? 0;
  let captureLease: { workerId: string; leaseId: string } | null = null;

  const storage: StorageGateway = {
    async list<T = unknown>(entity: StorageEntity): Promise<T[]> {
      if (entity === "memory-capture-jobs") return Array.from(jobs.values()) as T[];
      if (entity === "connections") {
        return (options.connections ?? [
          { id: "connection-1", provider: "openai", model: "foreground-model", enabled: true },
        ]) as T[];
      }
      return [] as T[];
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "memory-capture-jobs") return (jobs.get(id) ?? null) as T | null;
      if (entity === "canonical-memories") return (canonicalMemories.get(id) ?? null) as T | null;
      if (entity === "personas" && id === "persona-1") return (options.persona ?? null) as T | null;
      if (entity === "app-settings" && id === "model-routing" && options.modelRouting !== undefined) {
        return { id, value: options.modelRouting } as T;
      }
      return null;
    },
    async create<T = unknown>(entity: StorageEntity, value: Record<string, unknown>): Promise<T> {
      if (entity === "memory-capture-jobs") {
        const row = { ...value, id: String(value.id) };
        jobs.set(row.id, row);
        return row as T;
      }
      return { id: "created", ...value } as T;
    },
    async update<T = unknown>(entity: StorageEntity, id: string, patch: Record<string, unknown>): Promise<T> {
      if (entity === "memory-capture-jobs") {
        const row = { ...(jobs.get(id) ?? { id }), ...patch };
        jobs.set(id, row);
        return row as T;
      }
      return { id, ...patch } as T;
    },
    async delete(): Promise<{ deleted: boolean }> {
      return { deleted: true };
    },
    async listChatMessages<T = unknown>(): Promise<T[]> {
      return Array.from(messages.values()) as T[];
    },
    async getChatMessage<T = unknown>(messageId: string): Promise<T | null> {
      return (messages.get(messageId) ?? null) as T | null;
    },
    async createChatMessage<T = unknown>(): Promise<T> {
      return {} as T;
    },
    async updateChatMessage<T = unknown>(messageId: string, patch: Record<string, unknown>): Promise<T> {
      const row = { ...(messages.get(messageId) ?? { id: messageId }), ...patch };
      messages.set(messageId, row);
      return row as T;
    },
    async deleteChatMessage(messageId: string): Promise<{ deleted: boolean }> {
      messages.delete(messageId);
      return { deleted: true };
    },
    async patchChatMessageExtra<T = unknown>(messageId: string, extraPatch: Record<string, unknown>): Promise<T> {
      const row = messages.get(messageId) ?? { id: messageId };
      const currentExtra = row.extra && typeof row.extra === "object" && !Array.isArray(row.extra) ? row.extra : {};
      const next = { ...row, extra: { ...currentExtra, ...extraPatch } };
      messages.set(messageId, next);
      return next as T;
    },
    async patchChatMetadata<T = unknown>(): Promise<T> {
      return {} as T;
    },
    async patchChatSummaries<T = unknown>(): Promise<T> {
      return {} as T;
    },
    async listChatMemories<T = unknown>(): Promise<T[]> {
      return [] as T[];
    },
    async refreshChatMemories<T = unknown>(chatId: string, refreshOptions?: RefreshChatMemoriesOptions): Promise<T> {
      refreshCalls.push({ chatId, options: refreshOptions });
      if (refreshFailures > 0) {
        refreshFailures -= 1;
        throw new Error("provider unavailable");
      }
      return {
        rebuilt: 1,
        capture: {
          operation: "created",
          memory: { id: "memory-1", content: "Celia's cat is named Miso." },
        },
      } as T;
    },
    async previewChatMemoryCapture(chatId, sourceMessageIds): Promise<ChatMemoryCapturePreview> {
      previewCalls.push({ chatId, sourceMessageIds });
      return {
        version: 1,
        chatId,
        sourceMessageIds,
        fingerprint: "capture-fingerprint",
        candidate: {
          id: "transcript-candidate",
          chatId,
          content: "Celia's cat is named Miso.",
          canonicalMemoryVersion: 1,
          memoryKind: "transcript",
          scopeType: "chat",
          scopeId: chatId,
          status: "active",
          messageCount: sourceMessageIds.length,
          messageIds: sourceMessageIds,
          firstMessageAt: "2026-01-01T00:01:00.000Z",
          lastMessageAt: "2026-01-01T00:02:00.000Z",
          createdAt: "2026-01-01T00:03:00.000Z",
          hasEmbedding: false,
        },
      };
    },
    async commitChatMemoryCapture(body) {
      if (!body.leaseId || captureLease?.leaseId !== body.leaseId) throw { code: "memory_capture_lease_lost" };
      commitCalls.push(body);
      if (refreshFailures > 0) {
        refreshFailures -= 1;
        throw new Error("provider unavailable");
      }
      return {
        operation: "created",
        memory: {
          id: "memory-1",
          chatId: body.chatId,
          content: "Celia's cat is named Miso.",
          memoryKind: "transcript",
          status: "active",
          messageCount: body.sourceMessageIds.length,
          messageIds: body.sourceMessageIds,
          firstMessageAt: "2026-01-01T00:01:00.000Z",
          lastMessageAt: "2026-01-01T00:02:00.000Z",
          createdAt: "2026-01-01T00:03:00.000Z",
          hasEmbedding: true,
        },
      };
    },
    async getWorldState<T = unknown>(): Promise<T | null> {
      return null;
    },
    async saveTrackerSnapshot<T = unknown>(): Promise<T> {
      return {} as T;
    },
    async listLorebookEntries<T = unknown>(): Promise<T[]> {
      return [] as T[];
    },
    async createLorebookEntries<T = unknown>(): Promise<T[]> {
      return [] as T[];
    },
    async addChatMessageSwipe<T = unknown>(): Promise<T> {
      return {} as T;
    },
    async promptFull<T = unknown>(): Promise<T | null> {
      return null;
    },
    async createMemory(body) {
      const row = { ...body, id: String(body.id), createdAt: body.createdAt ?? "", updatedAt: body.updatedAt ?? "" };
      canonicalMemories.set(row.id, row);
      return row as never;
    },
    async updateMemory(memoryId, patch) {
      const row = { ...(canonicalMemories.get(memoryId) ?? { id: memoryId }), ...patch };
      canonicalMemories.set(memoryId, row);
      return row as never;
    },
    async rebuildMemoryIndex() {
      return { rebuilt: 1 };
    },
    async queryMemoryIndex(body) {
      return Array.from(canonicalMemories.values()).filter(
        (memory) =>
          !body?.scope ||
          ((memory.scope as { kind?: string; id?: string } | undefined)?.kind === body.scope.kind &&
            (memory.scope as { kind?: string; id?: string } | undefined)?.id === body.scope.id),
      ) as never;
    },
    async queryMemories(body) {
      return Array.from(canonicalMemories.values()).filter(
        (memory) =>
          !body?.scope ||
          ((memory.scope as { kind?: string; id?: string } | undefined)?.kind === body.scope.kind &&
            (memory.scope as { kind?: string; id?: string } | undefined)?.id === body.scope.id),
      ) as never;
    },
  };
  Object.assign(storage, {
    async acquireMemoryCaptureWorker(workerId: string, leaseId?: string) {
      if (leaseId) {
        return captureLease?.workerId === workerId && captureLease.leaseId === leaseId ? leaseId : null;
      }
      if (captureLease) return null;
      captureLease = { workerId, leaseId: `capture-lease-${workerId}` };
      return captureLease.leaseId;
    },
    async releaseMemoryCaptureWorker(workerId: string, leaseId: string) {
      releaseCalls.push({ workerId, leaseId });
      if (captureLease?.workerId === workerId && captureLease.leaseId === leaseId) captureLease = null;
    },
    async updateMemoryCaptureJob(leaseId: string, jobId: string, patch: Record<string, unknown>) {
      if (captureLease?.leaseId !== leaseId) throw { code: "memory_capture_lease_lost" };
      return storage.update("memory-capture-jobs", jobId, patch);
    },
    async createMemoryCaptureMemory(
      leaseId: string,
      body: Parameters<NonNullable<StorageGateway["createMemory"]>>[0],
      knowledgeEdges = [],
    ) {
      if (captureLease?.leaseId !== leaseId) throw { code: "memory_capture_lease_lost" };
      knowledgeEdgeCalls.push(knowledgeEdges);
      return storage.createMemory!(body);
    },
    async updateMemoryCaptureMemory(
      leaseId: string,
      memoryId: string,
      patch: Parameters<NonNullable<StorageGateway["updateMemory"]>>[1],
      knowledgeEdges = [],
    ) {
      if (captureLease?.leaseId !== leaseId) throw { code: "memory_capture_lease_lost" };
      knowledgeEdgeCalls.push(knowledgeEdges);
      return storage.updateMemory!(memoryId, patch);
    },
    async patchMemoryCaptureMessageExtra(leaseId: string, messageId: string, patch: Record<string, unknown>) {
      if (captureLease?.leaseId !== leaseId) throw { code: "memory_capture_lease_lost" };
      return storage.patchChatMessageExtra(messageId, patch);
    },
  });

  async function enqueue() {
    return enqueueAutomaticMemoryCaptureJob(
      storage,
      {
        chat: options.chat ?? { id: "chat-1", mode: "conversation" },
        characters: options.characters ?? [{ id: "char-1" }],
        savedUserMessage: messages.get("user-1"),
        savedAssistantMessage: messages.get("assistant-1"),
        connectionId: "connection-1",
      },
      "2026-01-01T00:03:00.000Z",
    );
  }

  const llm = passingValueReviewLlm();
  return {
    storage,
    dependencies: { storage, llm },
    jobs,
    canonicalMemories,
    messages,
    refreshCalls,
    previewCalls,
    commitCalls,
    releaseCalls,
    knowledgeEdgeCalls,
    revokeCaptureLease: () => {
      captureLease = null;
    },
    enqueue,
  };
}

describe("automatic memory capture queue", () => {
  it("commits deterministic target and persona disclosure edges", async () => {
    const harness = queueStorage({ chat: { id: "chat-1", mode: "roleplay", personaId: "persona-1" } });
    await harness.enqueue();
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm });

    expect(harness.knowledgeEdgeCalls).toHaveLength(1);
    expect(harness.knowledgeEdgeCalls[0]).toEqual([
      expect.objectContaining({ holder: { kind: "character", id: "char-1" }, stance: "believes" }),
      expect.objectContaining({ holder: { kind: "persona", id: "persona-1" }, stance: "believes" }),
    ]);
  });

  it("recovers formal-scene witnesses from queued jobs created before the participant field", async () => {
    const harness = queueStorage({
      chat: { id: "chat-1", mode: "roleplay", sceneId: "scene-1" },
      characters: [
        { id: "char-1", name: "Mira" },
        { id: "char-2", name: "Sol" },
      ],
    });
    harness.messages.set("assistant-1", {
      ...message("assistant-1", "assistant", "Mira revealed the brass key."),
      characterId: "char-1",
    });
    const queued = await harness.enqueue();
    const legacyQueued = { ...queued };
    delete legacyQueued.participantCharacterIds;
    harness.jobs.set(queued!.id as string, legacyQueued);
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "scene_event",
            content: "Mira revealed the brass key.",
            confidence: 0.97,
            evidence: "explicit_screen_event",
            sourceMessageIds: ["assistant-1"],
          },
        ],
      }),
    );

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm });

    expect(harness.knowledgeEdgeCalls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ holder: { kind: "character", id: "char-1" }, stance: "knows" }),
        expect.objectContaining({ holder: { kind: "character", id: "char-2" }, stance: "knows" }),
        expect.objectContaining({ holder: { kind: "world", id: "world" }, stance: "knows" }),
      ]),
    );
  });

  it("does not schedule durable capture on runtimes without lease support", async () => {
    vi.useFakeTimers();
    try {
      const harness = queueStorage();
      await harness.enqueue();
      harness.storage.acquireMemoryCaptureWorker = undefined;
      harness.storage.releaseMemoryCaptureWorker = undefined;
      harness.storage.updateMemoryCaptureJob = undefined;
      harness.storage.createMemoryCaptureMemory = undefined;
      harness.storage.updateMemoryCaptureMemory = undefined;
      harness.storage.patchMemoryCaptureMessageExtra = undefined;

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(vi.getTimerCount()).toBe(0);
      expect([...harness.jobs.values()]).toEqual([expect.objectContaining({ status: "pending" })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off when another runtime owns the durable capture lease", async () => {
    vi.useFakeTimers();
    try {
      const harness = queueStorage();
      await harness.enqueue();
      let acquisitionCalls = 0;
      harness.storage.acquireMemoryCaptureWorker = async () => {
        acquisitionCalls += 1;
        return null;
      };

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(acquisitionCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(9_999);
      expect(acquisitionCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(acquisitionCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off when acquiring the capture lease fails", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const harness = queueStorage();
      await harness.enqueue();
      let acquisitionCalls = 0;
      harness.storage.acquireMemoryCaptureWorker = async () => {
        acquisitionCalls += 1;
        throw new Error("Unhandled browser-harness command: memory_capture_worker_acquire");
      };

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(acquisitionCalls).toBe(1);
      expect(warn).toHaveBeenCalledWith("[memory-capture] pass failed; retrying in 60s", expect.any(Error));

      await vi.advanceTimersByTimeAsync(59_999);
      expect(acquisitionCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(acquisitionCalls).toBe(2);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not let new capture work start a pass during its backoff", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const harness = queueStorage();
      await harness.enqueue();
      let acquisitionCalls = 0;
      harness.storage.acquireMemoryCaptureWorker = async () => {
        acquisitionCalls += 1;
        throw new Error("Unhandled browser-harness command: memory_capture_worker_acquire");
      };

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      // A second request while the first pass runs queues a rerun.
      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(acquisitionCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(10_000);
      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(49_999);
      expect(acquisitionCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(acquisitionCalls).toBe(2);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("holds a rerun queued during a denied pass for the lease heartbeat", async () => {
    vi.useFakeTimers();
    try {
      const harness = queueStorage();
      await harness.enqueue();
      let acquisitionCalls = 0;
      harness.storage.acquireMemoryCaptureWorker = async () => {
        acquisitionCalls += 1;
        return null;
      };

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(acquisitionCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(9_999);
      expect(acquisitionCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(acquisitionCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows only one runtime to process the durable capture queue", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    let extractionCalls = 0;
    let releaseExtraction = () => {};
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseExtraction = resolve;
    });
    const llm = passingValueReviewLlm(async () => {
      extractionCalls += 1;
      markStarted();
      await gate;
      return JSON.stringify({ memories: [] });
    });

    const first = processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm });
    await started;
    const second = processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm });
    try {
      await vi.waitFor(() => expect(extractionCalls).toBe(1));
    } finally {
      releaseExtraction();
    }
    await Promise.all([first, second]);
    expect(extractionCalls).toBe(1);
  });

  it("stops before persistence when the durable capture lease is lost", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    const originalPreview = harness.storage.previewChatMemoryCapture!.bind(harness.storage);
    harness.storage.previewChatMemoryCapture = async (...args) => {
      const preview = await originalPreview(...args);
      harness.revokeCaptureLease();
      return preview;
    };

    await expect(processAutomaticMemoryCaptureQueue(harness.dependencies)).rejects.toMatchObject({
      code: "memory_capture_lease_lost",
    });

    expect(harness.canonicalMemories.size).toBe(0);
    expect(harness.commitCalls).toHaveLength(0);
  });

  it("retries a lease-interrupted canonical batch without duplicates", async () => {
    const harness = queueStorage();
    harness.messages.set("user-1", message("user-1", "user", "My cat's name is Miso. I like quiet mornings."));
    const job = await harness.enqueue();
    const originalCreate = harness.storage.createMemoryCaptureMemory!.bind(harness.storage);
    let writes = 0;
    harness.storage.createMemoryCaptureMemory = async (...args) => {
      const created = await originalCreate(...args);
      writes += 1;
      if (writes === 1) harness.revokeCaptureLease();
      return created;
    };
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
          {
            kind: "preference",
            content: "{{user}} likes quiet mornings.",
            confidence: 0.91,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );

    await expect(processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm })).rejects.toMatchObject({
      code: "memory_capture_lease_lost",
    });

    expect(writes).toBe(1);
    expect(harness.canonicalMemories.size).toBe(1);
    expect(harness.commitCalls).toHaveLength(0);
    const firstPersisted = Array.from(harness.canonicalMemories.values())[0];
    expect(firstPersisted).toMatchObject({
      kind: "fact",
      content: "{{user}}'s cat is named Miso.",
      payload: { sourceMessageIds: ["user-1"] },
    });
    const firstPersistedId = String(firstPersisted?.id);

    await harness.storage.update("memory-capture-jobs", String(job?.id), {
      leaseExpiresAt: "2000-01-01T00:00:00.000Z",
    });
    await expect(
      processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2100-01-01T00:00:00.000Z" }),
    ).resolves.toMatchObject({ completed: 1, retryable: 0 });

    const persisted = Array.from(harness.canonicalMemories.values());
    const persistedIds = persisted.map((memory) => String(memory.id));
    expect(persistedIds).toHaveLength(2);
    expect(new Set(persistedIds).size).toBe(2);
    expect(persisted.find((memory) => memory.content === "{{user}}'s cat is named Miso.")?.id).toBe(firstPersistedId);
    expect(
      persisted
        .map((memory) => ({
          kind: memory.kind,
          content: memory.content,
          sourceMessageIds: (memory.payload as JsonRecord | undefined)?.sourceMessageIds,
        }))
        .sort((left, right) => String(left.kind).localeCompare(String(right.kind))),
    ).toEqual([
      {
        kind: "fact",
        content: "{{user}}'s cat is named Miso.",
        sourceMessageIds: ["user-1"],
      },
      {
        kind: "preference",
        content: "{{user}} likes quiet mornings.",
        sourceMessageIds: ["user-1"],
      },
    ]);
    expect(harness.commitCalls).toHaveLength(1);
    const completedJob = harness.jobs.get(String(job?.id));
    expect(completedJob?.status).toBe("completed");
    const affectedIds = completedJob?.affectedCanonicalMemoryIds as string[];
    expect(affectedIds).toEqual(persistedIds);
    expect(new Set(affectedIds).size).toBe(affectedIds.length);
    // A completed job keeps the ids that identify it, not copies of the message text.
    expect(completedJob?.sourceMessageIds).toEqual(job?.sourceMessageIds);
    expect(completedJob?.sourceMessages).toEqual([]);
    expect(completedJob?.referenceMessages).toEqual([]);
  });

  it("times out a hung lease renewal and still attempts release", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    const originalAcquire = harness.storage.acquireMemoryCaptureWorker!.bind(harness.storage);
    let acquisitionCalls = 0;
    harness.storage.acquireMemoryCaptureWorker = async (...args) => {
      acquisitionCalls += 1;
      if (acquisitionCalls <= 2) return originalAcquire(...args);
      return new Promise<string | null>(() => {});
    };
    const llm = passingValueReviewLlm(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return JSON.stringify({ memories: [] });
    });

    const processing = processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { leaseHeartbeatMs: 1, leaseRequestTimeoutMs: 20 },
    );

    await expect(processing).resolves.toMatchObject({ completed: 0, retryable: 1 });
    expect(harness.releaseCalls).toHaveLength(1);

    harness.storage.acquireMemoryCaptureWorker = originalAcquire;
    await expect(
      processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2100-01-01T00:00:00.000Z" }),
    ).resolves.toMatchObject({ leaseAcquired: true, completed: 1 });
    expect(harness.jobs.get(String(job?.id))?.status).toBe("completed");
  });

  it("does not reuse a colliding legacy job without an exact capture identity match", async () => {
    const harness = queueStorage();
    const identity = "2\u001fchat-1\u001fuser-1\u001fassistant-1";
    const legacyId = legacyMemoryId("memory-capture", identity);
    harness.jobs.set(legacyId, {
      id: legacyId,
      status: "completed",
      captureVersion: 2,
      chatId: "unrelated-chat",
      sourceMessageIds: ["unrelated-message"],
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const job = await harness.enqueue();

    expect(job?.id).not.toBe(legacyId);
    expect(job?.chatId).toBe("chat-1");
    expect(harness.jobs.size).toBe(2);
  });

  it("reuses a matching legacy job id", async () => {
    const harness = queueStorage();
    const identity = "2\u001fchat-1\u001fuser-1\u001fassistant-1";
    const legacyId = legacyMemoryId("memory-capture", identity);
    harness.jobs.set(legacyId, {
      id: legacyId,
      status: "completed",
      captureVersion: 2,
      chatId: "chat-1",
      sourceMessageIds: ["user-1", "assistant-1"],
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const job = await harness.enqueue();

    expect(job?.id).toBe(legacyId);
    expect(harness.jobs.size).toBe(1);
  });

  it("resolves the dedicated background connection when the queued job runs", async () => {
    const harness = queueStorage({
      connections: [
        { id: "connection-1", provider: "nanogpt", model: "foreground-model", enabled: true },
        {
          id: "background-connection",
          provider: "openai",
          model: "background-model",
          enabled: true,
          defaultForAgents: true,
        },
      ],
    });
    await harness.enqueue();
    const requests: Parameters<LlmGateway["complete"]>[0][] = [];
    const llm = passingValueReviewLlm(async (request) => {
      requests.push(request);
      return JSON.stringify({ memories: [] });
    });

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });

    expect(requests).not.toHaveLength(0);
    expect(requests.every((request) => request.connectionId === "background-connection")).toBe(true);
    expect(requests[0]?.model).toBe("background-model");
  });

  it("sends every memory call to the memory helper route over the agents default", async () => {
    const harness = queueStorage({
      connections: [
        { id: "connection-1", provider: "nanogpt", model: "foreground-model", enabled: true },
        { id: "agents-default", provider: "openai", model: "agent-model", enabled: true, defaultForAgents: true },
        { id: "cheap", name: "Cheap", provider: "openai", model: "cheap-model", enabled: true },
      ],
      modelRouting: { version: 1, routes: { memory: "cheap" } },
    });
    await harness.enqueue();
    const requests: Parameters<LlmGateway["complete"]>[0][] = [];
    const llm: LlmGateway = {
      ...passingValueReviewLlm(),
      async complete(request) {
        requests.push(request);
        return isValueReviewRequest(request) ? JSON.stringify({ proposals: [] }) : JSON.stringify({ memories: [] });
      },
    };

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });

    // Extraction and the value review both ran on the routed connection.
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(requests.some(isValueReviewRequest)).toBe(true);
    expect(requests.every((request) => request.connectionId === "cheap")).toBe(true);
    expect(requests[0]?.model).toBe("cheap-model");
  });

  it("fails without calling any model when the memory route's connection is gone", async () => {
    const harness = queueStorage({
      connections: [
        { id: "connection-1", provider: "openai", model: "foreground-model", enabled: true, defaultForAgents: true },
      ],
      modelRouting: { version: 1, routes: { memory: "deleted-connection" } },
    });
    const job = await harness.enqueue();
    const complete = vi.fn(async () => JSON.stringify({ memories: [] }));
    const llm: LlmGateway = { ...passingValueReviewLlm(), complete };

    const result = await processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { now: "2026-01-01T00:03:00.000Z" },
    );

    expect(complete).not.toHaveBeenCalled();
    expect(result).toMatchObject({ failed: 1, retryable: 0 });
    expect(harness.jobs.get(String(job?.id))).toMatchObject({
      status: "failed",
      notCheckedReason: "route_unavailable",
      lastError: expect.stringContaining("The Memory helper is set to a connection that no longer exists."),
    });
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toMatchObject({
      status: "failed",
      notCheckedReason: "route_unavailable",
    });
  });

  it("snapshots named source and bounded reference context", async () => {
    const harness = queueStorage({
      chat: { id: "chat-1", mode: "conversation", personaId: "persona-1" },
      persona: { id: "persona-1", name: "Celia" },
      characters: [{ id: "char-1", name: "Pierrot" }],
    });
    harness.messages.set("prior-1", {
      id: "prior-1",
      chatId: "chat-1",
      role: "user",
      content: "I meant the circus accident.",
      characterId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const job = await harness.enqueue();

    expect(job).toEqual(
      expect.objectContaining({
        userLabel: "Celia",
        characterLabels: { "char-1": "Pierrot" },
        sourceMessageIds: ["user-1", "assistant-1"],
        referenceMessageIds: ["prior-1"],
        sourceMessages: [
          expect.objectContaining({ id: "user-1", speakerLabel: "Celia" }),
          expect.objectContaining({ id: "assistant-1", speakerLabel: "Pierrot" }),
        ],
        referenceMessages: [expect.objectContaining({ id: "prior-1", speakerLabel: "Celia" })],
      }),
    );
  });

  it("marks edited reference context stale instead of writing memory", async () => {
    const harness = queueStorage({
      chat: { id: "chat-1", mode: "conversation", personaId: "persona-1" },
      persona: { id: "persona-1", name: "Celia" },
      characters: [{ id: "char-1", name: "Pierrot" }],
    });
    harness.messages.set("prior-1", {
      id: "prior-1",
      chatId: "chat-1",
      role: "user",
      content: "I meant the circus accident.",
      characterId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const job = await harness.enqueue();
    await harness.storage.updateChatMessage("prior-1", { content: "I meant a different accident." });

    const result = await processAutomaticMemoryCaptureQueue(harness.dependencies, {
      now: "2026-01-01T00:03:00.000Z",
    });

    expect(result.stale).toBe(1);
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "stale", staleReason: "source_content_changed" }),
    );
    expect(Array.from(harness.canonicalMemories.values())).toHaveLength(0);
  });

  it("persists only candidates that pass the shared value review", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    const llm: LlmGateway = {
      async complete(request) {
        const prompt = request.messages.map((entry) => entry.content).join("\n");
        if (prompt.includes("memory_cleanup_value_review")) {
          return JSON.stringify({
            proposals: [
              {
                type: "discard",
                sourceIds: ["transcript-candidate"],
                reason: "Low-value memory",
              },
            ],
          });
        }
        return JSON.stringify({
          memories: [
            {
              kind: "fact",
              content: "{{user}}'s cat is named Miso.",
              confidence: 0.97,
              evidence: "direct_user_assertion",
              sourceMessageIds: ["user-1"],
            },
          ],
        });
      },
      async *stream() {
        yield { type: "done" };
      },
      async listModels() {
        return [];
      },
    };

    const result = await processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { now: "2026-01-01T00:03:00.000Z" },
    );

    expect(result.completed).toBe(1);
    expect(harness.previewCalls).toHaveLength(1);
    expect(harness.refreshCalls).toHaveLength(0);
    expect(harness.commitCalls).toHaveLength(0);
    expect(Array.from(harness.canonicalMemories.values())).toEqual([
      expect.objectContaining({ content: "{{user}}'s cat is named Miso." }),
    ]);
  });

  it("fails closed against an older runtime without two-phase capture", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    harness.storage.previewChatMemoryCapture = undefined;
    harness.storage.commitChatMemoryCapture = undefined;
    const llm: LlmGateway = {
      async complete() {
        return JSON.stringify({ memories: [] });
      },
      async *stream() {
        yield { type: "done" };
      },
      async listModels() {
        return [];
      },
    };

    const result = await processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { now: "2026-01-01T00:03:00.000Z" },
    );

    expect(result.retryable).toBe(1);
    expect(harness.refreshCalls).toHaveLength(0);
    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("fails closed and retries when value review fails", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    const llm: LlmGateway = {
      async complete(request) {
        if (isValueReviewRequest(request)) throw new Error("invalid structured response");
        return JSON.stringify({ memories: [] });
      },
      async *stream() {
        yield { type: "done" };
      },
      async listModels() {
        return [];
      },
    };

    const result = await processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { now: "2026-01-01T00:03:00.000Z" },
    );

    expect(result.retryable).toBe(1);
    expect(harness.commitCalls).toHaveLength(0);
    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("fails once without retrying an explicit provider configuration error", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    const llm = passingValueReviewLlm(async () => {
      throw new Error('Provider returned HTTP 400: reasoning_effort must be "high" or "max"');
    });

    const result = await processAutomaticMemoryCaptureQueue(
      { storage: harness.storage, llm },
      { now: "2026-01-01T00:03:00.000Z" },
    );

    expect(result).toMatchObject({ failed: 1, retryable: 0 });
    expect(harness.jobs.get(String(job?.id))).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: null });
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toMatchObject({
      status: "failed",
      failureCategory: "configuration_error",
    });
  });

  describe("captures that failed while a helper login was broken", () => {
    const expiredLogin = async (): Promise<string> => {
      throw new Error("Provider returned HTTP 401 Unauthorized: Your authentication token has expired.");
    };

    async function failFirstThenQueueSecond() {
      const harness = queueStorage();
      const first = await harness.enqueue();
      await processAutomaticMemoryCaptureQueue(
        { storage: harness.storage, llm: passingValueReviewLlm(expiredLogin) },
        { now: "2026-01-01T00:03:00.000Z" },
      );
      harness.messages.set("user-2", message("user-2", "user", "Miso hates the vacuum."));
      harness.messages.set("assistant-2", message("assistant-2", "assistant", "Poor Miso."));
      const second = await enqueueAutomaticMemoryCaptureJob(
        harness.storage,
        {
          chat: { id: "chat-1", mode: "conversation" },
          characters: [{ id: "char-1" }],
          savedUserMessage: harness.messages.get("user-2"),
          savedAssistantMessage: harness.messages.get("assistant-2"),
          connectionId: "connection-1",
        },
        "2026-01-02T00:00:00.000Z",
      );
      return { harness, firstId: String(first?.id), secondId: String(second?.id) };
    }

    it("runs them again once a capture on the same connection succeeds", async () => {
      const { harness, firstId, secondId } = await failFirstThenQueueSecond();
      expect(harness.jobs.get(firstId)).toMatchObject({
        status: "failed",
        notCheckedReason: "configuration_error",
        failedConnectionId: "connection-1",
      });

      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });

      expect(harness.jobs.get(secondId)).toMatchObject({ status: "completed" });
      expect(harness.jobs.get(firstId)).toMatchObject({ status: "pending", attempts: 0, failedCaptureRetries: 1 });

      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:02:00.000Z" });

      expect(harness.jobs.get(firstId)).toMatchObject({ status: "completed" });
      expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toMatchObject({
        status: "completed",
      });
    });

    it("leaves them alone when a different connection is the one that works", async () => {
      const { harness, firstId } = await failFirstThenQueueSecond();
      harness.jobs.set(firstId, { ...harness.jobs.get(firstId)!, failedConnectionId: "terra" });

      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });

      expect(harness.jobs.get(firstId)).toMatchObject({ status: "failed" });
    });

    it("fails an empty account once as out of credit and runs it again after a top-up", async () => {
      const harness = queueStorage();
      const first = await harness.enqueue();
      const outOfCredit = async (): Promise<string> => {
        throw new Error(
          "Provider returned HTTP 402 Payment Required: Insufficient USD balance. Available 0.000329 USD, required 0.000645 USD.",
        );
      };

      const result = await processAutomaticMemoryCaptureQueue(
        { storage: harness.storage, llm: passingValueReviewLlm(outOfCredit) },
        { now: "2026-01-01T00:03:00.000Z" },
      );

      const firstId = String(first?.id);
      expect(result).toMatchObject({ failed: 1, retryable: 0 });
      expect(harness.jobs.get(firstId)).toMatchObject({
        status: "failed",
        attempts: 1,
        notCheckedReason: "out_of_credit",
        failedConnectionId: "connection-1",
      });
      expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toMatchObject({
        status: "failed",
        notCheckedReason: "out_of_credit",
      });

      harness.messages.set("user-2", message("user-2", "user", "Miso hates the vacuum."));
      harness.messages.set("assistant-2", message("assistant-2", "assistant", "Poor Miso."));
      await enqueueAutomaticMemoryCaptureJob(
        harness.storage,
        {
          chat: { id: "chat-1", mode: "conversation" },
          characters: [{ id: "char-1" }],
          savedUserMessage: harness.messages.get("user-2"),
          savedAssistantMessage: harness.messages.get("assistant-2"),
          connectionId: "connection-1",
        },
        "2026-01-02T00:00:00.000Z",
      );
      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });

      expect(harness.jobs.get(firstId)).toMatchObject({ status: "pending", attempts: 0, failedCaptureRetries: 1 });
    });

    it("also runs again an empty-account failure saved before out_of_credit existed", async () => {
      const { harness, firstId, secondId } = await failFirstThenQueueSecond();
      harness.jobs.set(firstId, {
        ...harness.jobs.get(firstId)!,
        notCheckedReason: "provider_error",
        lastError: "Provider returned HTTP 402 Payment Required: Insufficient USD balance.",
      });

      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });

      expect(harness.jobs.get(secondId)).toMatchObject({ status: "completed" });
      expect(harness.jobs.get(firstId)).toMatchObject({ status: "pending", failedCaptureRetries: 1 });
    });

    it("leaves an ordinary provider failure alone after a success", async () => {
      const { harness, firstId } = await failFirstThenQueueSecond();
      harness.jobs.set(firstId, {
        ...harness.jobs.get(firstId)!,
        notCheckedReason: "provider_error",
        lastError: "Provider returned HTTP 503: overloaded",
      });

      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });

      expect(harness.jobs.get(firstId)).toMatchObject({ status: "failed" });
    });

    it("stops after two extra tries and ignores failures older than 30 days", async () => {
      const { harness, firstId } = await failFirstThenQueueSecond();
      harness.jobs.set(firstId, { ...harness.jobs.get(firstId)!, failedCaptureRetries: 2 });
      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-02T00:01:00.000Z" });
      expect(harness.jobs.get(firstId)).toMatchObject({ status: "failed" });

      const old = await failFirstThenQueueSecond();
      await processAutomaticMemoryCaptureQueue(old.harness.dependencies, { now: "2026-02-15T00:00:00.000Z" });
      expect(old.harness.jobs.get(old.firstId)).toMatchObject({ status: "failed" });
    });
  });

  it("does not duplicate canonical survivors after a partial retry", async () => {
    const harness = queueStorage({ refreshFailures: 1 });
    const job = await harness.enqueue();
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );
    const dependencies = { storage: harness.storage, llm };

    const first = await processAutomaticMemoryCaptureQueue(dependencies, {
      now: "2026-01-01T00:03:00.000Z",
    });
    const retryAt = String(harness.jobs.get(String(job?.id))?.nextAttemptAt);
    const second = await processAutomaticMemoryCaptureQueue(dependencies, { now: retryAt });

    expect(first.retryable).toBe(1);
    expect(second.completed).toBe(1);
    expect(harness.canonicalMemories.size).toBe(1);
    expect([...harness.canonicalMemories.keys()]).toEqual([expect.stringMatching(/^canonical-consequence-/)]);
    expect(harness.commitCalls).toHaveLength(2);
  });

  it("persists a typed consequence from the complete queued exchange and records its exact ID", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );
    const notices: unknown[] = [];
    const unsubscribe = subscribeAutomaticMemoryCaptureCompletions((notice) => notices.push(notice));

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });
    unsubscribe();

    const consequence = Array.from(harness.canonicalMemories.values()).find((memory) => memory.kind === "fact");
    expect(consequence).toEqual(
      expect.objectContaining({
        status: "active",
        scope: { kind: "character", id: "char-1" },
        content: "{{user}}'s cat is named Miso.",
        provenance: expect.objectContaining({ messageIds: ["user-1"] }),
      }),
    );
    expect(harness.jobs.get(String(job?.id))?.affectedCanonicalMemoryIds).toEqual([consequence?.id]);
    expect(notices).toEqual([
      {
        chatId: "chat-1",
        assistantMessageId: "assistant-1",
        operation: "created",
        memory: { id: consequence?.id, content: "{{user}}'s cat is named Miso." },
      },
    ]);
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toEqual(
      expect.objectContaining({
        consequences: {
          status: "completed",
          affected: [
            {
              operation: "created",
              memory: expect.objectContaining({
                id: consequence?.id,
                kind: "fact",
                status: "active",
              }),
            },
          ],
        },
      }),
    );
  });

  it("shows the extractor the memories it saved before, including ones with knowledge edges", async () => {
    const harness = queueStorage();
    const saved = {
      id: "memory-saved",
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "Celia's sister Mireille runs a lamp shop.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["older-1"] },
      tags: [],
      payload: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const secret = { ...saved, id: "memory-secret", content: "The crate holds Quell's stolen bell." };
    harness.canonicalMemories.set(saved.id, saved);
    harness.canonicalMemories.set(secret.id, secret);
    const edge = (memoryId: string, holderId: string) => ({
      id: `edge-${memoryId}`,
      memoryId,
      holder: { kind: "character", id: holderId },
      stance: "knows",
      status: "active",
      provenance: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const edges = [edge("memory-saved", "char-1"), edge("memory-secret", "char-2")];
    const allRows = harness.storage.queryMemories!;
    Object.assign(harness.storage, {
      // Like the Rust boundary: a query without the epistemic policy hides every memory with knowledge edges.
      queryMemories: async (body: Parameters<typeof allRows>[0]) =>
        (await allRows(body)).filter(
          (memory) => body?.epistemicPolicyVersion === 1 || !edges.some((row) => row.memoryId === memory.id),
        ),
      queryKnowledgeEdges: async () => edges,
    });
    await harness.enqueue();
    const prompts: string[] = [];
    const llm = passingValueReviewLlm(async (request) => {
      prompts.push(String(request.messages.at(-1)?.content));
      return JSON.stringify({ memories: [] });
    });

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });

    expect(prompts[0]).toContain("memory-saved | fact | active | Celia's sister Mireille runs a lamp shop.");
    expect(prompts[0]).not.toContain("Quell's stolen bell");
  });

  it("completes a pending capture job with the queued source exchange", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();

    const result = await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(result).toEqual({ leaseAcquired: true, processed: 1, completed: 1, retryable: 0, failed: 0, stale: 0 });
    expect(harness.previewCalls).toEqual([{ chatId: "chat-1", sourceMessageIds: ["user-1", "assistant-1"] }]);
    expect(harness.commitCalls).toHaveLength(1);
    expect(harness.refreshCalls).toHaveLength(0);
    expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed", attempts: 1 }));
  });

  it("pauses a draining queue before its next job when foreground generation starts", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    harness.messages.set("user-2", message("user-2", "user", "I moved to Osaka."));
    harness.messages.set("assistant-2", message("assistant-2", "assistant", "I'll remember that."));
    const secondJob = await enqueueAutomaticMemoryCaptureJob(
      harness.storage,
      {
        chat: { id: "chat-1", mode: "conversation" },
        characters: [{ id: "char-1" }],
        savedUserMessage: harness.messages.get("user-2"),
        savedAssistantMessage: harness.messages.get("assistant-2"),
        connectionId: "connection-1",
      },
      "2026-01-01T00:04:00.000Z",
    );

    let releaseFirstCommit: () => void = () => {};
    const firstCommitReleased = new Promise<void>((resolve) => {
      releaseFirstCommit = resolve;
    });
    let markFirstCommitStarted: () => void = () => {};
    const firstCommitStarted = new Promise<void>((resolve) => {
      markFirstCommitStarted = resolve;
    });
    const originalCommit = harness.storage.commitChatMemoryCapture!.bind(harness.storage);
    let commitCount = 0;
    harness.storage.commitChatMemoryCapture = async (body) => {
      commitCount += 1;
      if (commitCount === 1) {
        markFirstCommitStarted();
        await firstCommitReleased;
      }
      return originalCommit(body);
    };

    const processing = processAutomaticMemoryCaptureQueue(harness.dependencies, {
      now: "2026-01-01T00:05:00.000Z",
    });
    await firstCommitStarted;
    const releaseForegroundGeneration = beginForegroundGeneration(harness.storage);
    releaseFirstCommit();

    const result = await processing;
    expect(result.processed).toBe(1);
    expect(harness.jobs.get(String(secondJob?.id))?.status).toBe("pending");

    releaseForegroundGeneration();
    await vi.waitFor(() => expect(harness.jobs.get(String(secondJob?.id))?.status).toBe("completed"));
  });

  it("marks the assistant message extra after capture completes", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(harness.messages.get("assistant-1")?.extra).toEqual({
      memoryCapture: {
        status: "completed",
        jobId: String(job?.id),
        sourceMessageIds: ["user-1", "assistant-1"],
        completedAt: "2026-01-01T00:03:00.000Z",
        capture: {
          operation: "created",
          memory: { id: "memory-1", content: "Celia's cat is named Miso." },
        },
        valueReview: {
          status: "completed",
          reviewed: 1,
          rejected: 0,
          accepted: 1,
        },
        notCheckedReason: null,
        report: {
          version: 1,
          proposed: 0,
          saved: 0,
          savedInactive: 0,
          corrected: 0,
          skippedTotal: 0,
          skipped: [],
          transcript: "saved",
        },
        consequences: {
          status: "completed",
          affected: [],
        },
      },
    });
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({
        consequenceStatus: "completed",
        consequenceSkipReason: null,
        captureReport: expect.objectContaining({ transcript: "saved", skippedTotal: 0 }),
      }),
    );
  });

  it.each([
    ["blank content", { content: "" }],
    ["unknown kind", { kind: "legacy" }],
    ["unknown status", { status: "corrupt" }],
    ["blank provenance message ID", { provenance: { messageIds: [""] } }],
    ["non-string tag", { tags: ["trusted", 7] }],
    ["non-record payload", { payload: [] }],
  ])("does not expose an active memory with %s to extraction or report it", async (_label, malformedPatch) => {
    const harness = queueStorage();
    harness.canonicalMemories.set("malformed-memory", {
      id: "malformed-memory",
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "The user's cat used to be called Luna.",
      confidence: 0.9,
      provenance: { messageIds: ["user-old"] },
      tags: ["pet"],
      payload: {},
      createdAt: "2025-12-01T00:00:00.000Z",
      updatedAt: "2025-12-01T00:00:00.000Z",
      ...malformedPatch,
    });
    const job = await harness.enqueue();
    const prompts: string[] = [];
    const llm = passingValueReviewLlm(async (request) => {
      prompts.push(request.messages.map((entry) => entry.content).join("\n"));
      return JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
            supersedesMemoryId: "malformed-memory",
          },
        ],
      });
    });

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });

    expect(prompts.join("\n")).not.toContain("malformed-memory");
    expect(harness.jobs.get(String(job?.id))?.affectedCanonicalMemoryIds).toEqual([]);
    expect(Array.from(harness.canonicalMemories.values()).filter((memory) => memory.id !== "malformed-memory")).toEqual(
      [],
    );
  });

  it("does not publish raw transcript capture as saved memory", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    const notices: unknown[] = [];
    const unsubscribe = subscribeAutomaticMemoryCaptureCompletions((notice) => notices.push(notice));

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    unsubscribe();

    expect(notices).toEqual([]);
  });

  it("retries transient failures with bounded backoff before succeeding", async () => {
    const harness = queueStorage({ refreshFailures: 1 });
    const job = await harness.enqueue();
    const statuses: unknown[] = [];
    const unsubscribe = subscribeAutomaticMemoryCaptureStatuses((status) => statuses.push(status));

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    unsubscribe();
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "retryable", attempts: 1, lastError: "provider unavailable" }),
    );
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toEqual({
      status: "retryable",
      jobId: String(job?.id),
      sourceMessageIds: ["user-1", "assistant-1"],
      attempts: 1,
      nextAttemptAt: "2026-01-01T00:04:00.000Z",
      updatedAt: "2026-01-01T00:03:00.000Z",
    });
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).not.toHaveProperty("lastError");
    expect(statuses).toEqual([
      { chatId: "chat-1", assistantMessageId: "assistant-1", status: "processing" },
      { chatId: "chat-1", assistantMessageId: "assistant-1", status: "retryable" },
    ]);

    const retryAt = String(harness.jobs.get(String(job?.id))?.nextAttemptAt);
    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: retryAt });

    expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed", attempts: 2 }));
    expect(harness.commitCalls).toHaveLength(2);
    expect(harness.refreshCalls).toHaveLength(0);
  });

  it("marks a terminal capture failure without exposing its provider error on the message", async () => {
    const harness = queueStorage({ refreshFailures: 3 });
    const job = await harness.enqueue();

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    await processAutomaticMemoryCaptureQueue(harness.dependencies, {
      now: String(harness.jobs.get(String(job?.id))?.nextAttemptAt),
    });
    await processAutomaticMemoryCaptureQueue(harness.dependencies, {
      now: String(harness.jobs.get(String(job?.id))?.nextAttemptAt),
    });

    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).toEqual({
      status: "failed",
      jobId: String(job?.id),
      sourceMessageIds: ["user-1", "assistant-1"],
      attempts: 3,
      failureCategory: "capture_unavailable",
      notCheckedReason: "provider_error",
      updatedAt: "2026-01-01T00:09:00.000Z",
    });
    expect((harness.messages.get("assistant-1")?.extra as JsonRecord).memoryCapture).not.toHaveProperty("lastError");
    expect(harness.jobs.get(String(job?.id))?.lastError).toBe("provider unavailable");
  });

  it("wakes a retryable job at its backoff deadline without another generation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:03:00.000Z"));
    try {
      const harness = queueStorage({ refreshFailures: 1 });
      const job = await harness.enqueue();

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "retryable", attempts: 1 }));

      await vi.advanceTimersByTimeAsync(59_999);
      expect(harness.jobs.get(String(job?.id))?.status).toBe("retryable");

      await vi.advanceTimersByTimeAsync(1);
      expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed", attempts: 2 }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries scheduling after a storage list failure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:03:00.000Z"));
    try {
      const harness = queueStorage({ refreshFailures: 1 });
      const job = await harness.enqueue();
      const originalList = harness.storage.list.bind(harness.storage);
      let jobListCalls = 0;
      harness.storage.list = async (...args) => {
        if (args[0] === "memory-capture-jobs") {
          jobListCalls += 1;
          if (jobListCalls === 2) throw new Error("storage list unavailable");
        }
        return originalList(...args);
      };

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.jobs.get(String(job?.id))?.status).toBe("retryable");

      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed", attempts: 2 }));
      expect(jobListCalls).toBeGreaterThanOrEqual(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drains more than one bounded batch after a single schedule request", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:03:00.000Z"));
    try {
      const harness = queueStorage();
      const template = await harness.enqueue();
      for (let index = 1; index < 11; index += 1) {
        harness.jobs.set(`batch-job-${index}`, {
          ...template,
          id: `batch-job-${index}`,
          status: "pending",
          attempts: 0,
        } as JsonRecord);
      }

      scheduleAutomaticMemoryCaptureQueueProcessing(harness.dependencies);
      await vi.runAllTimersAsync();

      expect(Array.from(harness.jobs.values()).filter((job) => job.status === "completed")).toHaveLength(11);
      expect(harness.commitCalls).toHaveLength(11);
      expect(harness.refreshCalls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a transient consequence-extraction failure without duplicating canonical consequences", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    let attempts = 0;
    const llm = passingValueReviewLlm(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("extractor unavailable");
      return JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      });
    });
    const dependencies = { storage: harness.storage, llm };

    await processAutomaticMemoryCaptureQueue(dependencies, { now: "2026-01-01T00:03:00.000Z" });
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "retryable", attempts: 1, lastError: "extractor unavailable" }),
    );

    const retryAt = String(harness.jobs.get(String(job?.id))?.nextAttemptAt);
    await processAutomaticMemoryCaptureQueue(dependencies, { now: retryAt });

    expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed", attempts: 2 }));
    expect(Array.from(harness.canonicalMemories.values()).filter((memory) => memory.kind === "fact")).toHaveLength(1);
  });

  it("records terminal failure after max attempts", async () => {
    const harness = queueStorage({ refreshFailures: 3 });
    const job = await harness.enqueue();

    for (let index = 0; index < 3; index += 1) {
      const now = String(harness.jobs.get(String(job?.id))?.nextAttemptAt || "2026-01-01T00:03:00.000Z");
      await processAutomaticMemoryCaptureQueue(harness.dependencies, { now });
    }

    expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "failed", attempts: 3 }));
  });

  it("resumes a processing job after restart", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    await harness.storage.update("memory-capture-jobs", String(job?.id), { status: "processing" });

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(harness.jobs.get(String(job?.id))).toEqual(expect.objectContaining({ status: "completed" }));
  });

  it("marks edited or deleted source evidence stale instead of writing memory", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    await harness.storage.updateChatMessage("user-1", { content: "My cat's name changed." });

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(harness.previewCalls).toHaveLength(0);
    expect(harness.refreshCalls).toHaveLength(0);
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "stale", staleReason: "source_content_changed" }),
    );
  });

  it("marks a job stale when source evidence was deleted before processing", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    await harness.storage.deleteChatMessage("user-1");

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(harness.previewCalls).toHaveLength(0);
    expect(harness.refreshCalls).toHaveLength(0);
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "stale", staleReason: "source_message_deleted" }),
    );
  });

  it("marks a deleted chat's job stale without touching its missing messages", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    await harness.storage.deleteChatMessage("user-1");
    await harness.storage.deleteChatMessage("assistant-1");
    const patchExtra = vi.spyOn(harness.storage, "patchMemoryCaptureMessageExtra");

    const result = await processAutomaticMemoryCaptureQueue(harness.dependencies, {
      now: "2026-01-01T00:04:00.000Z",
    });

    expect(result).toEqual(expect.objectContaining({ stale: 1, retryable: 0, failed: 0 }));
    expect(patchExtra).not.toHaveBeenCalled();
    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "stale", staleReason: "source_message_deleted" }),
    );
  });

  it("uses a deterministic job id so enqueueing the same source evidence does not duplicate work", async () => {
    const harness = queueStorage();
    const first = await harness.enqueue();
    const second = await harness.enqueue();

    expect(first?.id).toBe(second?.id);
    expect(harness.jobs.size).toBe(1);

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(harness.commitCalls).toHaveLength(1);
    expect(harness.refreshCalls).toHaveLength(0);
  });

  it("persists attributed characters in character scope by default", async () => {
    const harness = queueStorage();

    const job = await harness.enqueue();

    expect(job).toEqual(
      expect.objectContaining({
        scopeKind: "character",
        scopeId: "char-1",
        scopeReason: "attributed_character",
        characterId: "char-1",
      }),
    );
  });

  it("keeps explicitly chat-only character memories local", async () => {
    const harness = queueStorage({ characters: [{ id: "char-1", memoryPersistence: "chat" }] });

    const job = await harness.enqueue();
    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(job).toEqual(
      expect.objectContaining({
        scopeKind: "chat",
        scopeId: "chat-1",
        scopeReason: "character_chat_only",
      }),
    );
    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("keeps an unattributed roleplay capture in scene scope without creating a character memory", async () => {
    const harness = queueStorage({
      chat: { id: "chat-1", mode: "roleplay", sceneId: "scene-1" },
      characters: [{ id: "other-character" }],
    });

    const job = await harness.enqueue();
    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(job).toEqual(
      expect.objectContaining({
        scopeKind: "scene",
        scopeId: "scene-1",
        scopeReason: "ambiguous_scene",
        characterId: null,
      }),
    );
    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("keeps raw local capture out of canonical character memory", async () => {
    const harness = queueStorage();
    await harness.enqueue();

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("does not promote raw capture when a completed job is resumed", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    await harness.storage.update("memory-capture-jobs", String(job?.id), { status: "processing" });

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("treats legacy jobs without persisted scope as chat-local", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    const jobId = String(job?.id);
    const legacyJob = { ...harness.jobs.get(jobId) };
    delete legacyJob.scopeKind;
    delete legacyJob.scopeReason;
    legacyJob.scopeType = "chat";
    legacyJob.scopeId = "chat-1";
    harness.jobs.set(jobId, legacyJob);

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });

    expect(harness.canonicalMemories.size).toBe(0);
  });

  it("recalls an extracted Conversation consequence for the same character in a later Roleplay", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.97,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );
    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });
    const consequence = Array.from(harness.canonicalMemories.values()).find((memory) => memory.kind === "fact");

    const recalled = await buildCanonicalMemoryContext(harness.storage, {
      chat: { id: "chat-2", mode: "roleplay", metadata: {} },
      storedMessages: [{ id: "roleplay-user-1", role: "user", content: "What was my cat's name?" }],
      latestUserInput: "What was my cat's name?",
      characters: [{ id: "char-1", name: "Mira", tags: [] }],
      maxContext: 4096,
    });

    expect(recalled?.block).toContain("{{user}}'s cat is named Miso.");
    expect(recalled?.attributionItems).toContainEqual(
      expect.objectContaining({ sourceId: consequence?.id, sourceCollection: "canonical-memories" }),
    );
  });
});

describe("automatic memory capture reasons on the reply", () => {
  function captureExtra(harness: ReturnType<typeof queueStorage>) {
    return (harness.messages.get("assistant-1")?.extra as JsonRecord | undefined)?.memoryCapture as
      JsonRecord | undefined;
  }

  it("records enqueue_failed on the reply when the job cannot be queued", async () => {
    const harness = queueStorage();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    harness.storage.create = async () => {
      throw new Error("disk full");
    };

    const job = await enqueueAndScheduleAutomaticMemoryCapture(harness.storage, {
      chat: { id: "chat-1", mode: "conversation" },
      characters: [{ id: "char-1" }],
      savedUserMessage: harness.messages.get("user-1"),
      savedAssistantMessage: harness.messages.get("assistant-1"),
    });
    warn.mockRestore();

    expect(job).toBeNull();
    expect(captureExtra(harness)).toEqual(
      expect.objectContaining({ status: "failed", notCheckedReason: "enqueue_failed", jobId: "" }),
    );
  });

  it("records no_reply_text on a reply that has nothing to capture", async () => {
    const harness = queueStorage();
    await harness.storage.updateChatMessage("assistant-1", { content: "   " });

    const job = await enqueueAndScheduleAutomaticMemoryCapture(harness.storage, {
      chat: { id: "chat-1", mode: "conversation" },
      characters: [{ id: "char-1" }],
      savedUserMessage: harness.messages.get("user-1"),
      savedAssistantMessage: harness.messages.get("assistant-1"),
    });

    expect(job).toBeNull();
    expect(harness.jobs.size).toBe(0);
    expect(captureExtra(harness)).toEqual(
      expect.objectContaining({ status: "skipped", notCheckedReason: "no_reply_text" }),
    );
  });

  it("puts the stale reason on the reply, not only on the job", async () => {
    const harness = queueStorage();
    await harness.enqueue();
    await harness.storage.updateChatMessage("user-1", { content: "My cat's name changed." });

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:04:00.000Z" });

    expect(captureExtra(harness)).toEqual(
      expect.objectContaining({ status: "failed", notCheckedReason: "source_content_changed" }),
    );
  });

  it("calls a refused transcript commit a changed exchange, not a model failure", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    harness.storage.commitChatMemoryCapture = async () => {
      throw new Error("Automatic memory capture preview is stale");
    };

    await processAutomaticMemoryCaptureQueue(harness.dependencies, { now: "2026-01-01T00:03:00.000Z" });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await processAutomaticMemoryCaptureQueue(harness.dependencies, {
        now: String(harness.jobs.get(String(job?.id))?.nextAttemptAt),
      });
    }

    expect(harness.jobs.get(String(job?.id))).toEqual(
      expect.objectContaining({ status: "failed", notCheckedReason: "transcript_changed" }),
    );
    expect(captureExtra(harness)).toEqual(
      expect.objectContaining({ status: "failed", notCheckedReason: "transcript_changed" }),
    );
  });

  it("stores the skip reasons of a completed capture on the job and the reply", async () => {
    const harness = queueStorage();
    const job = await harness.enqueue();
    const llm = passingValueReviewLlm(async () =>
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "Celia's cat is named Miso.",
            confidence: 0.95,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["assistant-1"],
          },
        ],
      }),
    );

    await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now: "2026-01-01T00:03:00.000Z" });

    const skipped = [{ reason: "evidence_mismatch", kind: "fact", content: "Celia's cat is named Miso." }];
    expect(harness.jobs.get(String(job?.id))?.captureReport).toEqual(
      expect.objectContaining({ proposed: 1, saved: 0, skippedTotal: 1, skipped }),
    );
    expect(captureExtra(harness)?.report).toEqual(expect.objectContaining({ skippedTotal: 1, skipped }));
  });

  describe("memories that expire", () => {
    const tired = {
      kind: "scene_event",
      content: "{{user}} said {{user}}'s cat Miso is asleep.",
      confidence: 0.95,
      evidence: "explicit_exchange",
      sourceMessageIds: ["user-1", "assistant-1"],
      lifespan: "passing",
    };
    const stored = (id: string, payload: JsonRecord, overrides: JsonRecord = {}): JsonRecord => ({
      id,
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: `${id} memory.`,
      confidence: 0.9,
      provenance: { sourceChatId: "chat-1", messageIds: ["old"] },
      title: null,
      tags: ["automatic"],
      payload: { automatic: true, ...payload },
      createdAt: "2025-12-01T00:00:00.000Z",
      updatedAt: "2025-12-01T00:00:00.000Z",
      ...overrides,
    });
    const over = { lifespan: "passing", expiresAt: "2025-12-31T00:00:00.000Z" };
    const capture = async (
      harness: ReturnType<typeof queueStorage>,
      memories: unknown[],
      now = "2026-01-01T00:04:00.000Z",
    ) => {
      const prompts: string[] = [];
      const llm = passingValueReviewLlm(async (request) => {
        prompts.push(request.messages.map((entry) => entry.content).join("\n"));
        if (prompts.length > 1)
          return JSON.stringify({ verdicts: memories.map((_m, index) => ({ index, faithful: true })) });
        return JSON.stringify({ memories });
      });
      await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm }, { now });
      return prompts[0] ?? "";
    };

    it("saves a passing memory with its expiry, counted from when it was said", async () => {
      const harness = queueStorage();
      await harness.enqueue();
      const prompt = await capture(harness, [tired]);

      expect([...harness.canonicalMemories.values()]).toEqual([
        expect.objectContaining({
          status: "active",
          payload: expect.objectContaining({ lifespan: "passing", expiresAt: "2026-01-04T00:01:00.000Z" }),
        }),
      ]);
      expect(prompt).toContain("Allowed lifespans: lasting, dated, passing.");
    });

    it("works out the day in the user's time zone", async () => {
      const harness = queueStorage();
      await enqueueAutomaticMemoryCaptureJob(harness.storage, {
        chat: { id: "chat-1", mode: "conversation" },
        characters: [{ id: "char-1" }],
        savedUserMessage: harness.messages.get("user-1"),
        savedAssistantMessage: harness.messages.get("assistant-1"),
        timeZone: "America/New_York",
      });
      expect(await capture(harness, [], "2099-01-01T00:00:00.000Z")).toContain("written on Wednesday 2025-12-31");
    });

    it("offers no dates in a story", async () => {
      const harness = queueStorage({ chat: { id: "chat-1", mode: "roleplay" } });
      await harness.enqueue();
      const prompt = await capture(harness, [{ ...tired, lifespan: "dated", expiresOn: "2026-01-02" }]);
      expect(prompt).toContain("Allowed lifespans: lasting, passing.");
      expect([...harness.canonicalMemories.values()][0]?.payload).toMatchObject({ lifespan: "lasting" });
    });

    it("saves a capture that ran too late as already expired", async () => {
      const harness = queueStorage();
      await harness.enqueue();
      await capture(harness, [tired], "2026-02-01T00:00:00.000Z");
      expect([...harness.canonicalMemories.values()]).toEqual([
        expect.objectContaining({ status: "stale", payload: expect.objectContaining({ staleReason: "expired" }) }),
      ]);
    });

    it("puts away expired memories and hides them from the extractor, leaving the rest alone", async () => {
      const harness = queueStorage();
      const rows = [
        stored("over", over),
        stored("lasting", {}),
        stored("pinned", over, { status: "pinned" }),
        stored("later", { ...over, expiresAt: "2026-06-01T00:00:00.000Z" }),
      ];
      for (const row of rows) harness.canonicalMemories.set(String(row.id), row);
      await harness.enqueue();
      const prompt = await capture(harness, []);

      expect(harness.canonicalMemories.get("over")).toMatchObject({
        status: "stale",
        payload: { automatic: true, ...over, staleReason: "expired" },
      });
      for (const row of rows.slice(1)) expect(harness.canonicalMemories.get(String(row.id))).toBe(row);
      expect(prompt).not.toContain("over memory.");
      expect(prompt).toContain("lasting memory.");
    });

    it("leaves an open scene's moments until the scene ends", async () => {
      const harness = queueStorage();
      const baseGet = harness.storage.get.bind(harness.storage);
      harness.storage.get = (async (entity: StorageEntity, id: string) =>
        entity === "chats" ? { id, metadata: { sceneStatus: "active" } } : baseGet(entity, id)) as never;
      harness.canonicalMemories.set("over", stored("over", over));
      await harness.enqueue();
      await capture(harness, []);
      expect(harness.canonicalMemories.get("over")).toMatchObject({ status: "active" });
    });

    it("still saves new memories when putting old ones away fails", async () => {
      const harness = queueStorage();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      harness.canonicalMemories.set("over", stored("over", over));
      (harness.storage as { updateMemoryCaptureMemory: unknown }).updateMemoryCaptureMemory = async () => {
        throw new Error("disk full");
      };
      await harness.enqueue();
      await capture(harness, [tired]);
      expect([...harness.canonicalMemories.values()].some((row) => String(row.content).includes("Miso"))).toBe(true);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it("does not warn when patching capture status returns 404 for a deleted reply", async () => {
      const harness = queueStorage();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await harness.enqueue();
      (harness.storage as { patchMemoryCaptureMessageExtra: unknown }).patchMemoryCaptureMessageExtra = async (
        _leaseId: string,
        _messageId: string,
        patch: Record<string, unknown>,
      ) => {
        const captureStatus = (patch.memoryCapture as Record<string, unknown> | undefined)?.status;
        if (captureStatus === "failed" || captureStatus === "retryable") {
          throw Object.assign(new Error("messages/assistant-1 was not found"), {
            status: 404,
            details: { code: "not_found", details: null, message: "messages/assistant-1 was not found" },
          });
        }
        return {};
      };
      const llm = passingValueReviewLlm(async () => {
        throw new Error("temporary failure");
      });

      const result = await processAutomaticMemoryCaptureQueue({ storage: harness.storage, llm });

      expect(result.retryable).toBe(1);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});
