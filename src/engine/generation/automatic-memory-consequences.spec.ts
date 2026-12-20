import { describe, expect, it, vi } from "vitest";

import type { LlmGateway } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import type { CanonicalMemoryInput, CanonicalMemoryPatch, CanonicalMemoryRecord } from "../contracts/types/memory";
import {
  extractCanonicalMemoryConsequences,
  persistCanonicalMemoryConsequences,
  stableHash,
} from "./automatic-memory-capture";

function llmReturning(raw: string): LlmGateway {
  return {
    complete: vi.fn(async () => raw),
    async *stream() {
      yield { type: "done" };
    },
    listModels: vi.fn(async () => []),
  };
}

function canonicalMemoryStorage(seed: CanonicalMemoryRecord[] = []) {
  const memories = new Map(seed.map((memory) => [memory.id, memory]));
  const storage = {
    get: vi.fn(async (_entity: string, id: string) => memories.get(id) ?? null),
    createMemory: vi.fn(async (input: CanonicalMemoryInput) => {
      const record = {
        ...input,
        id: String(input.id),
        status: input.status ?? "active",
        title: input.title ?? null,
        tags: input.tags ?? [],
        supersedesMemoryId: input.supersedesMemoryId ?? null,
        supersededByMemoryId: input.supersededByMemoryId ?? null,
        payload: input.payload ?? {},
        createdAt: input.createdAt ?? "2026-07-19T10:00:00.000Z",
        updatedAt: input.updatedAt ?? "2026-07-19T10:00:00.000Z",
      } satisfies CanonicalMemoryRecord;
      memories.set(record.id, record);
      return record;
    }),
    updateMemory: vi.fn(async (id: string, patch: CanonicalMemoryPatch) => {
      const record = { ...memories.get(id)!, ...patch, id, updatedAt: "2026-07-19T10:01:00.000Z" };
      memories.set(id, record);
      return record;
    }),
  } as unknown as StorageGateway;
  return { memories, storage };
}

describe("automatic canonical-memory consequence extraction", () => {
  it("extracts a direct user fact from the complete saved exchange with exact evidence provenance", async () => {
    const llm = llmReturning(
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "{{user}}'s cat is named Miso.",
            confidence: 0.96,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
        ],
      }),
    );

    const result = await extractCanonicalMemoryConsequences({
      llm,
      request: {
        version: 1,
        jobId: "job-1",
        chatId: "chat-1",
        mode: "conversation",
        scope: { kind: "character", id: "char-1" },
        activeCharacterId: "char-1",
        userLabel: "{{user}}",
        characterLabels: { "char-1": "Mira" },
        referenceMessages: [],
        sourceMessages: [
          {
            id: "user-1",
            chatId: "chat-1",
            role: "user",
            content: "My cat is named Miso.",
            characterId: null,
            createdAt: "2026-07-19T10:00:00.000Z",
            speakerLabel: "{{user}}",
          },
          {
            id: "assistant-1",
            chatId: "chat-1",
            role: "assistant",
            content: "I'll remember that.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:01.000Z",
            speakerLabel: "Mira",
          },
        ],
        eligibleMemories: [],
      },
    });

    expect(result).toEqual({
      candidates: [
        expect.objectContaining({
          kind: "fact",
          status: "active",
          scope: { kind: "character", id: "char-1" },
          content: "{{user}}'s cat is named Miso.",
          confidence: 0.96,
          provenance: expect.objectContaining({
            sourceChatId: "chat-1",
            messageIds: ["user-1"],
            characterId: "char-1",
          }),
          payload: expect.objectContaining({
            automatic: true,
            captureJobId: "job-1",
            evidence: "direct_user_assertion",
          }),
        }),
      ],
      skippedCount: 0,
      skipped: [],
      proposedCount: 1,
      correctedCount: 0,
    });
    expect(llm.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining("user-1 | user | {{user}} | My cat is named Miso."),
          }),
          expect.objectContaining({
            content: expect.stringContaining("assistant-1 | assistant | Mira | I'll remember that."),
          }),
        ]),
      }),
      undefined,
    );
  });

  it("reprocessing the same semantic consequence updates one stable canonical record", async () => {
    const { memories, storage } = canonicalMemoryStorage();
    const candidate = {
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "The user's cat is named Miso.",
      confidence: 0.96,
      provenance: { sourceChatId: "chat-1", messageIds: ["user-1"], characterId: "char-1" },
      tags: ["automatic", "consequence"],
      payload: { automatic: true, captureJobId: "job-1" },
    } satisfies CanonicalMemoryInput;

    const first = await persistCanonicalMemoryConsequences({
      storage,
      candidates: [candidate, candidate],
      eligibleMemories: [],
      now: "2026-07-19T10:00:00.000Z",
    });
    const second = await persistCanonicalMemoryConsequences({
      storage,
      candidates: [
        {
          ...candidate,
          provenance: { ...candidate.provenance, sourceChatId: "chat-2", messageIds: ["user-2"] },
          payload: { ...candidate.payload, captureJobId: "job-2" },
        },
      ],
      eligibleMemories: [...memories.values()],
      now: "2026-07-19T10:01:00.000Z",
    });
    await persistCanonicalMemoryConsequences({
      storage,
      candidates: [{ ...candidate, supersedesMemoryId: "not-an-eligible-memory" }],
      eligibleMemories: [...memories.values()],
      now: "2026-07-19T10:02:00.000Z",
    });

    expect(memories.size).toBe(1);
    expect(first.affected).toEqual([expect.objectContaining({ operation: "created" })]);
    expect(second.affected).toEqual([expect.objectContaining({ operation: "updated" })]);
    expect(second.affected[0]?.memory.provenance.messageIds).toEqual(["user-1", "user-2"]);
    expect([...memories.values()][0]?.supersedesMemoryId).toBeNull();
  });

  it("does not reuse an unrelated record at a colliding legacy consequence id", async () => {
    const content = "The user's cat is named Miso.";
    const legacyIdentity = `character:char-1:fact:${stableHash(content.toLowerCase())}`;
    const legacyId = `canonical-consequence-${stableHash(legacyIdentity)}`;
    const unrelated = {
      id: legacyId,
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "An unrelated legacy memory.",
      confidence: 0.7,
      provenance: { sourceChatId: "chat-old", messageIds: ["old-user"] },
      title: null,
      tags: [],
      supersedesMemoryId: null,
      supersededByMemoryId: null,
      payload: { semanticIdentity: "unrelated:identity" },
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:00:00.000Z",
    } satisfies CanonicalMemoryRecord;
    const { memories, storage } = canonicalMemoryStorage([unrelated]);

    const result = await persistCanonicalMemoryConsequences({
      storage,
      candidates: [
        {
          kind: "fact",
          status: "active",
          scope: { kind: "character", id: "char-1" },
          content,
          confidence: 0.96,
          provenance: { sourceChatId: "chat-1", messageIds: ["user-1"], characterId: "char-1" },
          payload: { automatic: true, captureJobId: "job-1" },
        },
      ],
      eligibleMemories: [],
      now: "2026-07-19T10:00:00.000Z",
    });

    expect(memories.size).toBe(2);
    expect(memories.get(legacyId)).toEqual(unrelated);
    expect(result.affected).toEqual([
      expect.objectContaining({ operation: "created", memory: expect.not.objectContaining({ id: legacyId }) }),
    ]);
  });

  it("updates a matching legacy consequence record in place", async () => {
    const content = "The user's cat is named Miso.";
    const legacyIdentity = `character:char-1:fact:${stableHash(content.toLowerCase())}`;
    const legacyId = `canonical-consequence-${stableHash(legacyIdentity)}`;
    const legacy = {
      id: legacyId,
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content,
      confidence: 0.7,
      provenance: { sourceChatId: "chat-old", messageIds: ["old-user"] },
      title: null,
      tags: [],
      supersedesMemoryId: null,
      supersededByMemoryId: null,
      payload: { semanticIdentity: legacyIdentity },
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:00:00.000Z",
    } satisfies CanonicalMemoryRecord;
    const { memories, storage } = canonicalMemoryStorage([legacy]);

    const result = await persistCanonicalMemoryConsequences({
      storage,
      candidates: [
        {
          kind: "fact",
          status: "active",
          scope: { kind: "character", id: "char-1" },
          content,
          confidence: 0.96,
          provenance: { sourceChatId: "chat-1", messageIds: ["user-1"], characterId: "char-1" },
          payload: { automatic: true, captureJobId: "job-1" },
        },
      ],
      eligibleMemories: [],
      now: "2026-07-19T10:00:00.000Z",
    });

    expect(memories.size).toBe(1);
    expect(result.affected).toEqual([
      expect.objectContaining({ operation: "updated", memory: expect.objectContaining({ id: legacyId }) }),
    ]);
  });

  it("supersedes only an eligible active memory and preserves both sides of the history link", async () => {
    const oldMemory = {
      id: "old-cat-name",
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "The user's cat is named Mochi.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-old", messageIds: ["old-user"] },
      title: null,
      tags: [],
      supersedesMemoryId: null,
      supersededByMemoryId: null,
      payload: {},
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:00:00.000Z",
    } satisfies CanonicalMemoryRecord;
    const { memories, storage } = canonicalMemoryStorage([oldMemory]);

    const result = await persistCanonicalMemoryConsequences({
      storage,
      candidates: [
        {
          kind: "contradiction",
          status: "active",
          scope: { kind: "character", id: "char-1" },
          content: "The user's cat is named Miso, not Mochi.",
          confidence: 0.98,
          provenance: { sourceChatId: "chat-1", messageIds: ["user-1"], characterId: "char-1" },
          supersedesMemoryId: "old-cat-name",
          payload: { automatic: true, captureJobId: "job-2" },
        },
      ],
      eligibleMemories: [oldMemory],
      now: "2026-07-19T10:00:00.000Z",
    });

    const created = result.affected[0]?.memory;
    expect(created?.supersedesMemoryId).toBe("old-cat-name");
    expect(result.affected).toEqual([
      expect.objectContaining({ operation: "created", memory: expect.objectContaining({ id: created?.id }) }),
      expect.objectContaining({ operation: "superseded", memory: expect.objectContaining({ id: "old-cat-name" }) }),
    ]);
    expect(memories.get("old-cat-name")).toEqual(
      expect.objectContaining({ status: "superseded", supersededByMemoryId: created?.id }),
    );
  });

  it.each(["pinned", "stale", "deleted"] as const)(
    "does not rewrite a supplied %s memory through the persistence boundary",
    async (status) => {
      const protectedMemory = {
        id: `protected-${status}`,
        kind: "fact",
        status,
        scope: { kind: "character", id: "char-1" },
        content: "The user's cat is named Mochi.",
        confidence: 0.9,
        provenance: { sourceChatId: "chat-old", messageIds: ["old-user"] },
        title: null,
        tags: status === "pinned" ? ["manual"] : [],
        supersedesMemoryId: null,
        supersededByMemoryId: null,
        payload: status === "pinned" ? { source: "manual" } : {},
        createdAt: "2026-07-18T10:00:00.000Z",
        updatedAt: "2026-07-18T10:00:00.000Z",
      } satisfies CanonicalMemoryRecord;
      const { memories, storage } = canonicalMemoryStorage([protectedMemory]);

      const result = await persistCanonicalMemoryConsequences({
        storage,
        candidates: [
          {
            kind: "contradiction",
            status: "active",
            scope: { kind: "character", id: "char-1" },
            content: "The user's cat is named Miso, not Mochi.",
            confidence: 0.98,
            provenance: { sourceChatId: "chat-1", messageIds: ["user-1"], characterId: "char-1" },
            supersedesMemoryId: protectedMemory.id,
            payload: { automatic: true, captureJobId: "job-protected" },
          },
        ],
        eligibleMemories: [protectedMemory],
        now: "2026-07-19T10:00:00.000Z",
      });

      expect(result.affected).toEqual([
        expect.objectContaining({
          operation: "created",
          memory: expect.objectContaining({ supersedesMemoryId: null }),
        }),
      ]);
      expect(memories.get(protectedMemory.id)).toEqual(protectedMemory);
    },
  );

  it("rejects an assistant-authored guess presented as a fact about the user", async () => {
    const llm = llmReturning(
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            content: "The user secretly dislikes crowds.",
            confidence: 0.91,
            evidence: "explicit_exchange",
            sourceMessageIds: ["assistant-1"],
          },
          {
            kind: "fact",
            content: "The user's cat is named Miso.",
            confidence: 0.99,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
          {
            kind: "fact",
            content: "The user dislikes crowds.",
            confidence: 0.99,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1", "assistant-1"],
          },
        ],
      }),
    );

    const result = await extractCanonicalMemoryConsequences({
      llm,
      request: {
        version: 1,
        jobId: "job-1",
        chatId: "chat-1",
        mode: "conversation",
        scope: { kind: "character", id: "char-1" },
        activeCharacterId: "char-1",
        userLabel: "{{user}}",
        characterLabels: { "char-1": "Mira" },
        referenceMessages: [],
        sourceMessages: [
          {
            id: "user-1",
            chatId: "chat-1",
            role: "user",
            content: "The station is busy tonight.",
            characterId: null,
            createdAt: "2026-07-19T10:00:00.000Z",
            speakerLabel: "{{user}}",
          },
          {
            id: "assistant-1",
            chatId: "chat-1",
            role: "assistant",
            content: "You probably dislike crowds.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:01.000Z",
            speakerLabel: "Mira",
          },
        ],
        eligibleMemories: [],
      },
    });

    expect(result).toMatchObject({ candidates: [], skippedCount: 3 });
  });

  it("accepts supported promises, relationship changes, scene events, plot state, and eligible contradictions", async () => {
    const llm = llmReturning(
      JSON.stringify({
        memories: [
          {
            kind: "preference",
            content: "{{user}} prefers this room kept quiet.",
            confidence: 0.9,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
          },
          {
            kind: "promise",
            content: "Mira promised to keep the archive door closed.",
            confidence: 0.88,
            evidence: "explicit_promise",
            sourceMessageIds: ["assistant-1"],
          },
          {
            kind: "relationship_state",
            content: "Mira trusts {{user}} with the key, and {{user}} trusts Mira with the key.",
            confidence: 0.81,
            evidence: "explicit_exchange",
            sourceMessageIds: ["user-1", "assistant-1"],
          },
          {
            kind: "scene_event",
            content: "Mira locked the archive door.",
            confidence: 0.93,
            evidence: "explicit_screen_event",
            sourceMessageIds: ["assistant-1"],
          },
          {
            kind: "plot_state",
            content: "The archive door is locked.",
            confidence: 0.93,
            evidence: "explicit_screen_event",
            sourceMessageIds: ["assistant-plot"],
          },
          {
            kind: "contradiction",
            content: "{{user}}'s cat is named Miso, not Mochi.",
            confidence: 0.98,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
            supersedesMemoryId: "old-cat-name",
          },
        ],
      }),
    );
    const eligibleMemory = {
      id: "old-cat-name",
      kind: "fact",
      status: "active",
      scope: { kind: "character", id: "char-1" },
      content: "The user's cat is named Mochi.",
      confidence: 0.9,
      provenance: { sourceChatId: "chat-old", messageIds: ["old-user"] },
      title: null,
      tags: [],
      supersedesMemoryId: null,
      supersededByMemoryId: null,
      payload: {},
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:00:00.000Z",
    } satisfies CanonicalMemoryRecord;

    const result = await extractCanonicalMemoryConsequences({
      llm,
      request: {
        version: 1,
        jobId: "job-2",
        chatId: "chat-1",
        mode: "roleplay",
        scope: { kind: "character", id: "char-1" },
        activeCharacterId: "char-1",
        userLabel: "{{user}}",
        characterLabels: { "char-1": "Mira" },
        referenceMessages: [],
        sourceMessages: [
          {
            id: "user-1",
            chatId: "chat-1",
            role: "user",
            content: "Miso is my cat, not Mochi. I trust Mira with the key. Please keep this room quiet.",
            characterId: null,
            createdAt: "2026-07-19T10:00:00.000Z",
            speakerLabel: "{{user}}",
          },
          {
            id: "assistant-1",
            chatId: "chat-1",
            role: "assistant",
            content: "Mira trusts {{user}} with the key. I promise I'll keep the archive door closed. Mira locked it.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:01.000Z",
            speakerLabel: "Mira",
          },
          {
            id: "assistant-plot",
            chatId: "chat-1",
            role: "assistant",
            content: "The archive door is locked.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:02.000Z",
            speakerLabel: "Mira",
          },
        ],
        eligibleMemories: [eligibleMemory],
      },
    });

    expect(result.skippedCount).toBe(0);
    expect(result.candidates.map((candidate) => candidate.kind)).toEqual([
      "preference",
      "promise",
      "relationship_state",
      "scene_event",
      "plot_state",
      "contradiction",
    ]);
    expect(result.candidates.at(-1)?.supersedesMemoryId).toBe("old-cat-name");
    expect(result.candidates[2]?.provenance.messageIds).toEqual(["user-1", "assistant-1"]);
  });

  it("rejects relationship state supported by only one overlapping evidence token", async () => {
    const result = await extractCanonicalMemoryConsequences({
      llm: llmReturning(
        JSON.stringify({
          memories: [
            {
              kind: "relationship_state",
              content: "The user and Mira are allies forever.",
              confidence: 0.92,
              evidence: "explicit_exchange",
              sourceMessageIds: ["assistant-1"],
            },
          ],
        }),
      ),
      request: {
        version: 1,
        jobId: "job-weak-relationship",
        chatId: "chat-1",
        mode: "roleplay",
        scope: { kind: "character", id: "char-1" },
        activeCharacterId: "char-1",
        userLabel: "{{user}}",
        characterLabels: { "char-1": "Mira" },
        referenceMessages: [],
        sourceMessages: [
          {
            id: "assistant-1",
            chatId: "chat-1",
            role: "assistant",
            content: "We are allies now.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:01.000Z",
            speakerLabel: "Mira",
          },
        ],
        eligibleMemories: [],
      },
    });

    expect(result).toMatchObject({ candidates: [], skippedCount: 1 });
  });

  it("rejects low-confidence role reversal, unsupported inference, and invented supersession IDs", async () => {
    const llm = llmReturning(
      JSON.stringify({
        memories: [
          {
            kind: "relationship_state",
            content: "Mira may distrust {{user}}.",
            confidence: 0.52,
            evidence: "explicit_exchange",
            sourceMessageIds: ["user-1", "assistant-1"],
          },
          {
            kind: "relationship_state",
            content: "Mira secretly despises the user.",
            confidence: 0.99,
            evidence: "inference",
            sourceMessageIds: ["assistant-1"],
          },
          {
            kind: "contradiction",
            content: "An unsupported correction.",
            confidence: 0.99,
            evidence: "direct_user_assertion",
            sourceMessageIds: ["user-1"],
            supersedesMemoryId: "invented-id",
          },
        ],
      }),
    );

    const result = await extractCanonicalMemoryConsequences({
      llm,
      request: {
        version: 1,
        jobId: "job-3",
        chatId: "chat-1",
        mode: "conversation",
        scope: { kind: "character", id: "char-1" },
        activeCharacterId: "char-1",
        userLabel: "{{user}}",
        characterLabels: { "char-1": "Mira" },
        referenceMessages: [],
        sourceMessages: [
          {
            id: "user-1",
            chatId: "chat-1",
            role: "user",
            content: "Mira, I am not sure whether I trust you yet.",
            characterId: null,
            createdAt: "2026-07-19T10:00:00.000Z",
            speakerLabel: "{{user}}",
          },
          {
            id: "assistant-1",
            chatId: "chat-1",
            role: "assistant",
            content: "I understand.",
            characterId: "char-1",
            createdAt: "2026-07-19T10:00:01.000Z",
            speakerLabel: "Mira",
          },
        ],
        eligibleMemories: [],
      },
    });

    expect(result.candidates).toEqual([]);
    expect(result.skippedCount).toBe(3);
  });

  describe("lifespans", () => {
    const NOW = "2026-12-08T12:00:00.000Z";
    const candidate = (payload: Record<string, unknown>, overrides: Partial<CanonicalMemoryInput> = {}) =>
      ({
        kind: "fact",
        status: "active",
        scope: { kind: "character", id: "char-1" },
        content: "Rook is resting today.",
        confidence: 0.9,
        provenance: { sourceChatId: "chat-1", messageIds: ["m-1"] },
        tags: ["automatic"],
        payload: { automatic: true, ...payload },
        ...overrides,
      }) as CanonicalMemoryInput;
    const passing = { lifespan: "passing", expiresAt: "2026-12-11T12:00:00.000Z" };
    const save = (
      storage: StorageGateway,
      input: CanonicalMemoryInput,
      eligible: CanonicalMemoryRecord[] = [],
      now = NOW,
    ) => persistCanonicalMemoryConsequences({ storage, candidates: [input], eligibleMemories: eligible, now });
    const older = (id: string, kind: CanonicalMemoryRecord["kind"]) =>
      ({
        ...candidate({}),
        id,
        kind,
        content: "Rook runs every morning.",
        createdAt: NOW,
        updatedAt: NOW,
      }) as CanonicalMemoryRecord;

    it("does not duplicate or revive an expired memory when a job runs again", async () => {
      const { memories, storage } = canonicalMemoryStorage();
      await save(storage, candidate(passing));
      await save(storage, candidate(passing), [], "2027-01-01T00:00:00.000Z");
      expect([...memories.values()]).toHaveLength(1);
      expect([...memories.values()][0]).toMatchObject({ status: "stale", payload: { staleReason: "expired" } });
    });

    it("brings an expired memory back when it comes up again later", async () => {
      const { memories, storage } = canonicalMemoryStorage();
      await save(storage, candidate(passing), [], "2027-01-01T00:00:00.000Z");
      await save(
        storage,
        candidate({ ...passing, expiresAt: "2027-02-01T00:00:00.000Z" }),
        [],
        "2027-01-30T00:00:00.000Z",
      );
      const [only] = [...memories.values()];
      expect(only).toMatchObject({ status: "active", payload: { expiresAt: "2027-02-01T00:00:00.000Z" } });
      expect(only?.payload).not.toHaveProperty("staleReason");
    });

    it("never lets a passing memory retire a lasting one", async () => {
      const lasting = older("lasting-1", "fact");
      const { memories, storage } = canonicalMemoryStorage([lasting]);
      await save(storage, candidate(passing, { supersedesMemoryId: "lasting-1" }), [lasting]);
      expect(memories.get("lasting-1")?.status).toBe("active");
      expect([...memories.values()].find((row) => row.id !== "lasting-1")?.supersedesMemoryId).toBeNull();
    });

    it("lets the outcome of a promise retire the promise", async () => {
      const promise = older("promise-1", "promise");
      const { memories, storage } = canonicalMemoryStorage([promise]);
      await save(storage, candidate(passing, { supersedesMemoryId: "promise-1" }), [promise]);
      expect(memories.get("promise-1")?.status).toBe("superseded");
    });
  });
});
