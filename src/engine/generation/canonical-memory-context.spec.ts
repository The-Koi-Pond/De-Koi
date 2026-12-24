import { describe, expect, it, vi } from "vitest";

import type { StorageEntity, StorageGateway } from "../capabilities/storage";
import type {
  CanonicalMemoryQuery,
  CanonicalMemoryRecord,
  CanonicalMemorySemanticMatch,
  KnowledgeEdge,
} from "../contracts/types/memory";
import { assembleGenerationPrompt } from "./prompt-assembly";
import { buildCanonicalMemoryContext } from "./canonical-memory-context";
import type { JsonRecord } from "./runtime-records";

function asStorageValue<T>(value: unknown): T {
  return value as T;
}

function memory(overrides: Partial<CanonicalMemoryRecord> & { id: string; content: string }): CanonicalMemoryRecord {
  return {
    kind: "fact",
    status: "active",
    scope: { kind: "chat", id: "chat-1" },
    confidence: 0.8,
    provenance: {
      sourceChatId: "chat-1",
      messageIds: ["message-old"],
      sceneId: null,
      characterId: null,
      timestamp: "2026-07-01T10:00:00.000Z",
    },
    title: null,
    tags: [],
    supersedesMemoryId: null,
    supersededByMemoryId: null,
    payload: {},
    createdAt: "2026-07-01T10:00:00.000Z",
    updatedAt: "2026-07-01T10:00:00.000Z",
    ...overrides,
  };
}

function storageWithMemories(args: {
  indexed?: CanonicalMemoryRecord[];
  fallback?: CanonicalMemoryRecord[];
  fallbackError?: Error;
  semantic?: CanonicalMemorySemanticMatch[];
  semanticError?: Error;
}): StorageGateway {
  return {
    async list<T = unknown>() {
      return asStorageValue<T[]>([]);
    },
    async get() {
      return null;
    },
    async create<T = unknown>() {
      return asStorageValue<T>({});
    },
    async update<T = unknown>() {
      return asStorageValue<T>({});
    },
    async delete() {
      return { deleted: false };
    },
    async listChatMessages() {
      return [];
    },
    async getChatMessage() {
      return null;
    },
    async createChatMessage<T = unknown>() {
      return asStorageValue<T>({});
    },
    async updateChatMessage<T = unknown>() {
      return asStorageValue<T>({});
    },
    async deleteChatMessage() {
      return { deleted: false };
    },
    async patchChatMessageExtra<T = unknown>() {
      return asStorageValue<T>({});
    },
    async addChatMessageSwipe<T = unknown>() {
      return asStorageValue<T>({});
    },
    async patchChatMetadata<T = unknown>() {
      return asStorageValue<T>({});
    },
    async patchChatSummaries<T = unknown>() {
      return asStorageValue<T>({});
    },
    async listChatMemories() {
      return [];
    },
    async getWorldState() {
      return null;
    },
    async saveTrackerSnapshot<T = unknown>() {
      return asStorageValue<T>({});
    },
    async listLorebookEntries() {
      return [];
    },
    async listLorebookEntriesByLorebookIds() {
      return [];
    },
    async createLorebookEntries() {
      return [];
    },
    async promptFull() {
      return null;
    },
    queryMemoryIndex: vi.fn(async () => args.indexed ?? []),
    queryMemories: vi.fn(async () => {
      if (args.fallbackError) throw args.fallbackError;
      return args.fallback ?? [];
    }),
    ...(args.semantic || args.semanticError
      ? {
          querySemanticMemories: vi.fn(async () => {
            if (args.semanticError) throw args.semanticError;
            return args.semantic ?? [];
          }),
        }
      : {}),
  } as StorageGateway;
}

function promptStorage(memories: CanonicalMemoryRecord[], localMemories: JsonRecord[] = []): StorageGateway {
  const base = storageWithMemories({ indexed: memories });
  return {
    ...base,
    async list<T = unknown>(entity: StorageEntity): Promise<T[]> {
      if (["personas", "regex-scripts", "lorebooks", "agents", "prompts"].includes(entity)) return [];
      return asStorageValue<T[]>([]);
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "characters" && id === "char-1") {
        return asStorageValue<T>({ id: "char-1", name: "Mira", description: "Mira core.", tags: [] });
      }
      return null;
    },
    async listChatMemories<T = unknown>(): Promise<T[]> {
      return asStorageValue<T[]>(localMemories);
    },
  } as StorageGateway;
}

function groupPromptStorage(memories: CanonicalMemoryRecord[]): StorageGateway {
  const base = storageWithMemories({ indexed: [] });
  const characters = new Map([
    ["jester", { id: "jester", name: "Jester", description: "Jester core.", tags: [] }],
    ["harlequin", { id: "harlequin", name: "Harlequin", description: "Harlequin core.", tags: [] }],
  ]);
  return {
    ...base,
    async list<T = unknown>(entity: StorageEntity): Promise<T[]> {
      if (["personas", "regex-scripts", "lorebooks", "agents", "prompts"].includes(entity)) return [];
      return asStorageValue<T[]>([]);
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "characters") return asStorageValue<T>(characters.get(id) ?? null);
      return null;
    },
    queryMemoryIndex: vi.fn(async (query: CanonicalMemoryQuery) => {
      if (!query.scope) return memories;
      return memories.filter(
        (candidate) => candidate.scope.kind === query.scope?.kind && candidate.scope.id === query.scope.id,
      );
    }),
  } as StorageGateway;
}

describe("canonical memory context", () => {
  const edge = (overrides: Partial<KnowledgeEdge>): KnowledgeEdge => ({
    id: "edge-1",
    memoryId: "memory-secret",
    holder: { kind: "character", id: "alice" },
    stance: "knows",
    status: "active",
    confidence: null,
    provenance: [{ kind: "user_edit", author: "user", messageIds: [], createdAt: "2026-08-30T12:00:00Z" }],
    createdAt: "2026-08-30T12:00:00Z",
    updatedAt: "2026-08-30T12:00:00Z",
    ...overrides,
  });

  it("excludes another character's classified secret and attributes the decision", async () => {
    const secret = memory({ id: "memory-secret", content: "The brass key is under the chapel." });
    const rumor = memory({ id: "memory-rumor", content: "The brass key was thrown into the river." });
    const storage = {
      ...storageWithMemories({ indexed: [secret, rumor] }),
      queryKnowledgeEdges: vi.fn(async () => [
        edge({ memoryId: "memory-secret", holder: { kind: "character", id: "alice" } }),
        edge({ id: "edge-rumor", memoryId: "memory-rumor", holder: { kind: "character", id: "bob" } }),
      ]),
    } as StorageGateway;

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [{ id: "alice", name: "Alice", tags: [] }],
    });

    expect(result?.block).toContain("Alice knows: The brass key is under the chapel.");
    expect(result?.block).not.toContain("thrown into the river");
    expect(result?.attributionItems).toContainEqual(
      expect.objectContaining({
        sourceId: "memory-rumor",
        status: "skipped",
        metadata: expect.objectContaining({ epistemicReason: "missing_edge", epistemicPolicyVersion: 1 }),
      }),
    );
    expect(storage.queryMemoryIndex).toHaveBeenCalledWith(expect.objectContaining({ epistemicPolicyVersion: 1 }));
  });

  it("fails closed when knowledge-edge resolution becomes unavailable", async () => {
    const secret = memory({ id: "memory-secret", content: "The brass key is under the chapel." });
    const queryKnowledgeEdges = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("knowledge edge storage unavailable"));
    const storage = {
      ...storageWithMemories({ indexed: [secret] }),
      queryKnowledgeEdges,
    } as StorageGateway;

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [{ id: "alice", name: "Alice", tags: [] }],
    });
    expect(result?.block).toBe("");
    expect(result?.attributionItems).toContainEqual(
      expect.objectContaining({
        sourceId: "memory-secret",
        status: "skipped",
        metadata: expect.objectContaining({ epistemicReason: "epistemic_unavailable" }),
      }),
    );
    expect(queryKnowledgeEdges).toHaveBeenCalledTimes(2);
  });

  it("keeps legacy recall when the runtime explicitly lacks knowledge-edge support", async () => {
    const legacy = memory({ id: "memory-legacy", content: "The brass key is under the chapel." });
    const queryKnowledgeEdges = vi.fn(async () => []);
    const storage = {
      ...storageWithMemories({ indexed: [legacy] }),
      knowledgeEdgeCapabilities: vi.fn(async () => ({ knowledge_edges_v1: false })),
      queryKnowledgeEdges,
    } as StorageGateway;

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [{ id: "alice", name: "Alice", tags: [] }],
    });

    expect(result?.block).toContain("The brass key is under the chapel.");
    expect(queryKnowledgeEdges).not.toHaveBeenCalled();
  });

  it("uses intersection semantics for an untargeted merged Roleplay prompt", async () => {
    const secret = memory({ id: "memory-secret", content: "The brass key is under the chapel." });
    const storage = {
      ...storageWithMemories({ indexed: [secret] }),
      queryKnowledgeEdges: vi.fn(async () => [edge({})]),
    } as StorageGateway;

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [
        { id: "alice", name: "Alice", tags: [] },
        { id: "bob", name: "Bob", tags: [] },
      ],
    });

    expect(result?.block).toBe("");
    expect(result?.attributionItems).toContainEqual(
      expect.objectContaining({
        sourceId: "memory-secret",
        status: "skipped",
        metadata: expect.objectContaining({ epistemicReason: "merged_intersection_failed" }),
      }),
    );
  });

  it("can retrieve a superseded claim that the responder still believes", async () => {
    const oldClaim = memory({
      id: "memory-old-claim",
      status: "superseded",
      supersededByMemoryId: "memory-correction",
      content: "The duke is a traitor.",
    });
    const belief = edge({
      id: "edge-belief",
      memoryId: oldClaim.id,
      holder: { kind: "character", id: "alice" },
      stance: "believes",
    });
    const storage = {
      ...storageWithMemories({ indexed: [] }),
      queryMemories: vi.fn(async (query: CanonicalMemoryQuery) =>
        query.memoryIds?.includes(oldClaim.id) ? [oldClaim] : [],
      ),
      queryKnowledgeEdges: vi.fn(async () => [belief]),
    } as StorageGateway;

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Is the duke a traitor?",
      characters: [{ id: "alice", name: "Alice", tags: [] }],
    });

    expect(result?.block).toContain("Alice believes: The duke is a traitor.");
    expect(storage.queryMemories).toHaveBeenCalledWith(
      expect.objectContaining({
        memoryIds: ["memory-old-claim"],
        statuses: ["superseded"],
        epistemicPolicyVersion: 1,
      }),
    );
  });

  it("returns null by default so existing prompt behavior is preserved", async () => {
    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [] }), {
      chat: { id: "chat-1", mode: "conversation", metadata: {} },
      storedMessages: [{ id: "message-new", role: "user", content: "What about the brass key?" }],
      latestUserInput: "What about the brass key?",
      characters: [],
      maxContext: 4096,
    });

    expect(result).toBeNull();
  });

  it("injects indexed canonical memories with debug metadata and separated sections", async () => {
    const storage = storageWithMemories({
      indexed: [
        memory({
          id: "memory-fact",
          kind: "fact",
          content: "Mira keeps the brass key under the blue teacup.",
          tags: ["brass-key"],
          confidence: 0.93,
          payload: { importance: 0.8 },
        }),
        memory({
          id: "memory-relationship",
          kind: "relationship_state",
          content: "Mira trusts the user with the brass key after the lantern promise.",
          confidence: 0.88,
        }),
        memory({
          id: "memory-scene",
          kind: "scene_event",
          scope: { kind: "scene", id: "scene-1" },
          content: "The cafe scene paused after the brass key changed hands, with rain against the windows.",
          confidence: 0.82,
          provenance: {
            sourceChatId: "chat-1",
            messageIds: ["message-scene"],
            sceneId: "scene-1",
            characterId: "char-1",
            timestamp: "2026-07-01T11:00:00.000Z",
          },
        }),
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: {
        id: "chat-1",
        mode: "roleplay",
        characterIds: ["char-1"],
        metadata: { enableCanonicalMemoryRecall: true, sceneStatus: "active" },
      },
      storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key now?" }],
      latestUserInput: "Where is the brass key now?",
      characters: [{ id: "char-1", name: "Mira", description: "Mira core.", tags: [] }],
      maxContext: 4096,
    });

    expect(result?.block).toContain("<canonical_memories>");
    expect(result?.block).toContain("<durable_facts>");
    expect(result?.block).toContain("<relationship_state>");
    expect(result?.block).toContain("<scene_continuity>");
    expect(result?.block).toContain("Mira keeps the brass key");
    expect(result?.attributionItems[0]).toMatchObject({
      sourceId: "memory-fact",
      sourceCollection: "canonical-memories",
      metadata: expect.objectContaining({
        source: "canonical_memory",
        indexSource: "index",
        memoryKind: "fact",
        reasons: expect.arrayContaining(["keyword_match"]),
      }),
    });
    expect(storage.queryMemoryIndex).toHaveBeenCalled();
  });

  it("resolves the user identity token in prompt text without changing attribution evidence", async () => {
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [
          memory({
            id: "memory-user",
            content: "{{user}} keeps the brass key beside {{char}} and {{setvar::x::bad}}.",
          }),
        ],
      }),
      {
        chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
        storedMessages: [],
        latestUserInput: "Where is the brass key?",
        characters: [],
        personaName: "Celia",
        maxContext: 4096,
      },
    );

    expect(result?.block).toContain("Celia keeps the brass key beside {{char}} and {{setvar::x::bad}}.");
    expect(result?.block).not.toContain("{{user}}");
    expect(result?.attributionItems[0]?.snippet).toBe(
      "{{user}} keeps the brass key beside {{char}} and {{setvar::x::bad}}.",
    );
  });

  it("keeps persona text from closing the canonical memory wrapper", async () => {
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [memory({ id: "memory-user-tag", content: "{{user}} keeps the brass key." })],
      }),
      {
        chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
        storedMessages: [],
        latestUserInput: "Where is the brass key?",
        characters: [],
        personaName: "</canonical_memories> $&",
        maxContext: 4096,
      },
    );

    expect(result?.block).toContain("&lt;/canonical_memories&gt; $& keeps the brass key.");
    expect(result?.block.match(/<\/canonical_memories>/g)).toHaveLength(1);
  });

  it("does not treat same-character index membership as relevance", async () => {
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [
          memory({
            id: "memory-relevant",
            scope: { kind: "character", id: "harlequin" },
            content: "Harlequin agreed to behave when Jester needed space.",
          }),
          memory({
            id: "memory-unrelated-grief",
            scope: { kind: "character", id: "harlequin" },
            content: "Harlequin grieves for Columbina beneath the old theatre.",
          }),
          memory({
            id: "memory-unrelated-cards",
            scope: { kind: "character", id: "harlequin" },
            content: "Harlequin collects rare Pokemon cards in a lacquered box.",
          }),
          memory({
            id: "memory-unrelated-common-word",
            scope: { kind: "character", id: "harlequin" },
            content: "Harlequin asked Pierrot to save a seat before the performance.",
          }),
          memory({
            id: "memory-pinned",
            scope: { kind: "character", id: "harlequin" },
            status: "pinned",
            content: "Harlequin must never reveal the sealed backstage door.",
          }),
        ],
      }),
      {
        chat: { id: "chat-group", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
        storedMessages: [{ id: "message-new", role: "user", content: "YOU? reminding HIM to behave?" }],
        latestUserInput: "YOU? reminding HIM to behave?",
        characters: [{ id: "harlequin", name: "Harlequin", tags: [] }],
        maxContext: 4096,
      },
    );

    expect(result?.attributionItems.map((item) => item.sourceId)).toHaveLength(2);
    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(
      expect.arrayContaining(["memory-relevant", "memory-pinned"]),
    );
    expect(result?.block).not.toContain("Columbina");
    expect(result?.block).not.toContain("Pokemon cards");
    expect(result?.block).not.toContain("save a seat");
  });

  it("falls back to lexical canonical queries when index retrieval is unavailable", async () => {
    const storage = storageWithMemories({
      indexed: [],
      fallback: [
        memory({ id: "memory-unrelated", content: "Sunny picnic plans continue at noon." }),
        memory({ id: "memory-fallback", content: "The obsidian compass points toward the archive." }),
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [{ id: "message-new", role: "user", content: "Can you recall the obsidian compass?" }],
      latestUserInput: "Can you recall the obsidian compass?",
      characters: [],
      maxContext: 4096,
    });

    expect(result?.block).toContain("obsidian compass");
    expect(result?.block).not.toContain("Sunny picnic");
    expect(result?.attributionItems[0]?.metadata).toMatchObject({ indexSource: "lexical" });
  });

  it("retrieves a paraphrased character memory by provider similarity without keyword overlap", async () => {
    const semanticMemory = memory({
      id: "memory-promise",
      scope: { kind: "character", id: "jester" },
      content: "Jester swore beneath the carousel lights that the user would never face the ringmaster alone.",
      provenance: {
        sourceChatId: "chat-old",
        messageIds: ["message-old"],
        sceneId: null,
        characterId: "jester",
        timestamp: "2026-07-01T10:00:00.000Z",
      },
    });
    const lexicalDecoy = memory({
      id: "memory-word-game",
      scope: { kind: "character", id: "jester" },
      content: "Jester keeps a word puzzle in the ticket booth.",
    });
    const storage = storageWithMemories({
      indexed: [semanticMemory, lexicalDecoy],
      semantic: [
        {
          memory: semanticMemory,
          similarity: 0.86,
          connectionId: "embedding-connection",
          provider: "openai",
          model: "text-embedding-3-small",
        },
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-group", mode: "roleplay", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Will you keep your word?",
      characters: [{ id: "jester", name: "Jester", tags: [] }],
      connectionId: "generation-connection",
      maxContext: 4096,
    });

    expect(result?.attributionItems[0]?.sourceId).toBe("memory-promise");
    expect(result?.attributionItems[0]?.metadata).toMatchObject({
      retrievalSource: "semantic",
      semanticScore: 0.86,
      semanticProvider: "openai",
      semanticModel: "text-embedding-3-small",
      semanticConnectionId: "embedding-connection",
    });
    expect(storage.querySemanticMemories).toHaveBeenCalledWith({
      queryText: "Will you keep your word?",
      queries: [{ scope: { kind: "chat", id: "chat-group" } }, { scope: { kind: "character", id: "jester" } }],
      connectionId: "generation-connection",
      limit: 24,
      similarityThreshold: 0.28,
    });
  });

  it("rejects weak semantic and low-coverage lexical matches from character-scoped roleplay recall", async () => {
    const venom = memory({
      id: "memory-venom",
      scope: { kind: "character", id: "circus" },
      content: "Harlequin administered venom to Pierrot, leaving Pierrot conscious but paralyzed.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-venom"],
        sceneId: null,
        characterId: "circus",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });
    const pain = memory({
      id: "memory-pain",
      scope: { kind: "character", id: "circus" },
      content: "Chai asks Harlequin to hurt Chai severely during consensual roleplay.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-pain"],
        sceneId: null,
        characterId: "circus",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });
    const storage = storageWithMemories({
      indexed: [venom, pain],
      semantic: [
        { memory: venom, similarity: 0.32, provider: "nanogpt", model: "embedding", connectionId: "nano" },
        { memory: pain, similarity: 0.31, provider: "nanogpt", model: "embedding", connectionId: "nano" },
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "new-chat", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "I've never seen his hands under it. You're hurt.",
      characters: [{ id: "circus", name: "The Freak Circus", tags: [] }],
      connectionId: "nano",
    });

    expect(result).toBeNull();
  });

  it("rejects two generic lexical overlaps across a longer cross-chat roleplay turn", async () => {
    const oldMemory = memory({
      id: "memory-generic-overlap",
      scope: { kind: "character", id: "circus" },
      content: "Chai looks at Harlequin and asks whether everyone is ready.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-message"],
        sceneId: null,
        characterId: "circus",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });

    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [oldMemory] }), {
      chat: { id: "new-chat", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput:
        "I look at Doctor's injured hand and ask Jester whether the strange wound can be treated safely.",
      characters: [{ id: "circus", name: "The Freak Circus", tags: [] }],
    });

    expect(result).toBeNull();
  });

  it("recalls a named fact when the later question uses the noun form", async () => {
    const namedFact = memory({
      id: "memory-named-fact",
      scope: { kind: "character", id: "circus" },
      content: "{{user}}'s cat is named Miso.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-message"],
        sceneId: null,
        characterId: "circus",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });

    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [namedFact] }), {
      chat: { id: "new-chat", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "What was my cat's name?",
      characters: [{ id: "circus", name: "The Freak Circus", tags: [] }],
    });

    expect(result?.block).toContain("cat is named Miso");
  });

  it("admits the best moderate semantic match when the user explicitly asks the character to remember", async () => {
    const bracelet = memory({
      id: "memory-bracelet",
      scope: { kind: "character", id: "harlequin" },
      content:
        "After Chai lost an important bracelet and bought nonreturnable shorts that did not fit, Harlequin learned that clothing setbacks hit Chai hard.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-bracelet"],
        sceneId: null,
        characterId: "harlequin",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });
    const moth = memory({
      id: "memory-moth",
      scope: { kind: "character", id: "harlequin" },
      content: "Harlequin promised to send Chai a picture when the luna moth shadow box is finished.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-moth"],
        sceneId: null,
        characterId: "harlequin",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });
    const storage = storageWithMemories({
      indexed: [bracelet, moth],
      semantic: [
        { memory: bracelet, similarity: 0.34, provider: "nanogpt", model: "embedding", connectionId: "nano" },
        { memory: moth, similarity: 0.23, provider: "nanogpt", model: "embedding", connectionId: "nano" },
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "new-chat", mode: "conversation", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "do you remember what happened with my bracelet?",
      characters: [{ id: "harlequin", name: "Harlequin", tags: [] }],
      connectionId: "nano",
    });

    expect(result?.block).toContain("lost an important bracelet");
    expect(result?.block).not.toContain("luna moth");
  });

  it("admits at most three moderate semantic matches for one recall request", async () => {
    const memories = [0.36, 0.35, 0.34, 0.33, 0.32].map((similarity, index) => ({
      record: memory({
        id: `memory-trip-${index}`,
        scope: { kind: "character", id: "harlequin" },
        content: `Chai described trip detail number ${index} to Harlequin.`,
        provenance: {
          sourceChatId: "older-chat",
          messageIds: [`older-trip-${index}`],
          sceneId: null,
          characterId: "harlequin",
          timestamp: "2026-08-30T10:00:00.000Z",
        },
      }),
      similarity,
    }));
    const storage = storageWithMemories({
      indexed: memories.map((entry) => entry.record),
      semantic: memories.map((entry) => ({
        memory: entry.record,
        similarity: entry.similarity,
        provider: "nanogpt",
        model: "embedding",
        connectionId: "nano",
      })),
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "new-chat", mode: "conversation", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "remember the beach?",
      characters: [{ id: "harlequin", name: "Harlequin", tags: [] }],
      connectionId: "nano",
    });

    expect(result?.attributionItems.map((item) => item.sourceId).sort()).toEqual([
      "memory-trip-0",
      "memory-trip-1",
      "memory-trip-2",
    ]);
  });

  it.each([
    "i dropped something shiny under the bed and can't reach it",
    "i forgot my keys again",
    "remember to eat something today",
    "last time i went out it rained",
    "you forgot my keys at your place",
    "you remember the password, not me",
    "you remember the password, not me?",
    "did you lock the door? you forgot my keys at your place.",
  ])("keeps moderate semantic matches out for an ordinary statement: %s", async (latestUserInput) => {
    const bracelet = memory({
      id: "memory-bracelet",
      scope: { kind: "character", id: "harlequin" },
      content: "After Chai lost an important bracelet, Harlequin learned that clothing setbacks hit Chai hard.",
      provenance: {
        sourceChatId: "older-chat",
        messageIds: ["older-bracelet"],
        sceneId: null,
        characterId: "harlequin",
        timestamp: "2026-08-30T10:00:00.000Z",
      },
    });
    const storage = storageWithMemories({
      indexed: [bracelet],
      semantic: [{ memory: bracelet, similarity: 0.34, provider: "nanogpt", model: "embedding", connectionId: "nano" }],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "new-chat", mode: "conversation", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput,
      characters: [{ id: "harlequin", name: "Harlequin", tags: [] }],
      connectionId: "nano",
    });

    expect(result).toBeNull();
  });

  it("keeps lexical recall working when provider semantic retrieval fails", async () => {
    const storage = storageWithMemories({
      indexed: [memory({ id: "memory-fallback", content: "The obsidian compass points toward the archive." })],
      semanticError: Object.assign(new Error("provider unavailable"), {
        details: { code: "embedding_unavailable" },
      }),
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where does the obsidian compass point?",
      characters: [],
      connectionId: "generation-connection",
      maxContext: 4096,
    });

    expect(result?.block).toContain("obsidian compass");
    expect(result?.attributionItems[0]?.metadata).toMatchObject({
      retrievalSource: "lexical-fallback",
      semanticFallback: "embedding_unavailable",
    });
  });

  it("stops waiting for a slow semantic search at the deadline and keeps lexical recall", async () => {
    const storage = storageWithMemories({
      indexed: [memory({ id: "memory-late", content: "The obsidian compass points toward the archive." })],
      semantic: [],
    });
    storage.querySemanticMemories = vi.fn(() => new Promise<never>(() => undefined));
    const startedAt = Date.now();

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where does the obsidian compass point?",
      characters: [],
      connectionId: "generation-connection",
      maxContext: 4096,
      semanticDeadlineAt: startedAt + 50,
    });

    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(result?.block).toContain("obsidian compass");
    expect(result?.attributionItems[0]?.metadata).toMatchObject({
      retrievalSource: "lexical-fallback",
      semanticFallback: "semantic_late",
    });
  });

  it("merges durable canonical rows when the index covers only part of a scope", async () => {
    const indexedMemory = memory({
      id: "memory-indexed",
      content: "The obsidian compass points toward the archive.",
    });
    const storage = storageWithMemories({
      indexed: [indexedMemory],
      fallback: [
        indexedMemory,
        memory({
          id: "memory-unindexed",
          content: "The obsidian archive key is hidden beneath the clock.",
        }),
      ],
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [{ id: "message-new", role: "user", content: "What do we know about the obsidian items?" }],
      latestUserInput: "What do we know about the obsidian items?",
      characters: [],
      maxContext: 4096,
    });

    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-indexed", "memory-unindexed"]);
    expect(result?.attributionItems.map((item) => item.metadata?.indexSource)).toEqual(["index", "lexical"]);
  });

  it("preserves valid indexed recall when the supplemental durable query fails", async () => {
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [
          memory({
            id: "memory-indexed",
            content: "The obsidian compass points toward the archive.",
          }),
        ],
        fallbackError: new Error("durable query unavailable"),
      }),
      {
        chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
        storedMessages: [{ id: "message-new", role: "user", content: "Where does the obsidian compass point?" }],
        latestUserInput: "Where does the obsidian compass point?",
        characters: [],
        maxContext: 4096,
      },
    );

    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-indexed"]);
    expect(result?.attributionItems[0]?.metadata?.indexSource).toBe("index");
  });

  it("surfaces a durable query failure when no valid indexed recall exists", async () => {
    await expect(
      buildCanonicalMemoryContext(
        storageWithMemories({
          indexed: [],
          fallbackError: new Error("durable query unavailable"),
        }),
        {
          chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
          storedMessages: [{ id: "message-new", role: "user", content: "Where does the obsidian compass point?" }],
          latestUserInput: "Where does the obsidian compass point?",
          characters: [],
          maxContext: 4096,
        },
      ),
    ).rejects.toThrow("durable query unavailable");
  });

  it("filters stale index hits, superseded memories, deleted memories, and newest-message provenance", async () => {
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [
          memory({ id: "memory-deleted", status: "deleted", content: "Deleted brass key memory." }),
          memory({ id: "memory-superseded", status: "superseded", content: "Old brass key location." }),
          memory({
            id: "memory-newest",
            content: "The newest turn says the key is in hand.",
            provenance: {
              sourceChatId: "chat-1",
              messageIds: ["message-new"],
              sceneId: null,
              characterId: null,
              timestamp: "2026-07-02T10:00:00.000Z",
            },
          }),
          memory({
            id: "memory-active",
            content: "The active replacement says the brass key is under the teacup.",
            supersedesMemoryId: "memory-superseded",
          }),
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "conversation",
          metadata: { enableCanonicalMemoryRecall: true, memoryRecallReadBehindMessages: 1 },
        },
        storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key?" }],
        latestUserInput: "Where is the brass key?",
        characters: [],
        maxContext: 4096,
      },
    );

    expect(result?.block).toContain("active replacement");
    expect(result?.block).not.toContain("Deleted brass");
    expect(result?.block).not.toContain("Old brass");
    expect(result?.block).not.toContain("newest turn");
  });

  it("packs canonical memories inside the configured token budget", async () => {
    const longMemories = Array.from({ length: 8 }, (_, index) =>
      memory({
        id: `memory-${index}`,
        content: `The brass key detail ${index} ${"continues ".repeat(80)}`,
        confidence: 0.9,
      }),
    );

    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: longMemories }), {
      chat: {
        id: "chat-1",
        mode: "conversation",
        metadata: { enableCanonicalMemoryRecall: true, canonicalMemoryRecallTokenBudget: 80 },
      },
      storedMessages: [{ id: "message-new", role: "user", content: "brass key" }],
      latestUserInput: "brass key",
      characters: [],
      maxContext: 4096,
    });

    expect(result?.estimatedTokens).toBeLessThanOrEqual(80);
    expect(result?.attributionItems.length).toBeGreaterThan(0);
    expect(result?.attributionItems.length).toBeLessThan(longMemories.length);
  });

  it("does not inject anything when enabled but no canonical memories match", async () => {
    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [] }), {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [{ id: "message-new", role: "user", content: "hello" }],
      latestUserInput: "hello",
      characters: [],
      maxContext: 4096,
    });

    expect(result).toBeNull();
  });

  it("queries character scope by default when ordinary Memory Recall is enabled", async () => {
    const storage = storageWithMemories({ indexed: [] });

    await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-2", mode: "roleplay", metadata: {} },
      storedMessages: [],
      latestUserInput: "Do you remember Miso?",
      characters: [{ id: "char-1", name: "Mira", tags: [] }],
      maxContext: 4096,
    });

    expect(storage.queryMemoryIndex).toHaveBeenCalledWith({ scope: { kind: "character", id: "char-1" } });
  });

  it("skips the durable fallback when the lexical index is complete", async () => {
    const indexed = memory({
      id: "memory-indexed",
      content: "Mira left the brass key beneath the red teacup.",
    });
    const storage = storageWithMemories({ indexed: [indexed], fallback: [indexed] });
    Object.assign(storage, {
      memoryIndexHealth: vi.fn(async () => ({ version: 1, lexicalComplete: true })),
    });

    await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [],
      maxContext: 4096,
    });

    expect(storage.queryMemories).not.toHaveBeenCalled();
  });

  it("does not rebuild when an older runtime cannot report index health", async () => {
    const durable = memory({
      id: "memory-durable",
      content: "Mira left the brass key beneath the red teacup.",
    });
    const rebuildMemoryIndex = vi.fn(async () => ({ indexed: 1 }));
    const storage = storageWithMemories({ indexed: [], fallback: [durable] });
    Object.assign(storage, {
      memoryIndexHealth: vi.fn(async () => {
        throw new Error("unknown remote command: memory_index_health");
      }),
      rebuildMemoryIndex,
    });

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [],
      maxContext: 4096,
    });

    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-durable"]);
    expect(storage.queryMemories).toHaveBeenCalled();
    expect(rebuildMemoryIndex).not.toHaveBeenCalled();
  });

  it("rebuilds after durable fallback when index health explicitly reports incomplete", async () => {
    const durable = memory({
      id: "memory-durable",
      content: "Mira left the brass key beneath the red teacup.",
    });
    const rebuildMemoryIndex = vi.fn(async () => ({ indexed: 1 }));
    const storage = storageWithMemories({ indexed: [], fallback: [durable] });
    Object.assign(storage, {
      memoryIndexHealth: vi.fn(async () => ({ version: 1, lexicalComplete: false })),
      rebuildMemoryIndex,
    });

    await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [],
      maxContext: 4096,
    });

    expect(storage.queryMemories).toHaveBeenCalled();
    expect(rebuildMemoryIndex).toHaveBeenCalledTimes(1);
  });

  it("queries mixed canonical scopes in one batch while retaining their ranked results", async () => {
    const batch = vi.fn(async () => [
      memory({
        id: "memory-chat",
        content: "Mira left the brass key beneath the red teacup.",
        confidence: 0.91,
      }),
      memory({
        id: "memory-character",
        scope: { kind: "character", id: "char-1" },
        content: "Mira calls the brass key her favorite keepsake.",
        confidence: 0.72,
      }),
    ]);
    const storage = {
      ...storageWithMemories({ indexed: [] }),
      queryMemoryIndexBatch: batch,
    } as StorageGateway & { queryMemoryIndexBatch: typeof batch };

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where did Mira leave the brass key?",
      characters: [{ id: "char-1", name: "Mira", tags: [] }],
      maxContext: 4096,
    });

    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith([
      { scope: { kind: "chat", id: "chat-1" } },
      { scope: { kind: "character", id: "char-1" } },
    ]);
    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-character", "memory-chat"]);
  });

  it("filters batch rows whose scope was not requested", async () => {
    const batch = vi.fn(async () => [
      memory({
        id: "memory-unrequested",
        scope: { kind: "scene", id: "scene-other" },
        content: "A record from an unrelated scene.",
        confidence: 1,
      }),
      memory({
        id: "memory-chat",
        content: "Mira left the brass key beneath the red teacup.",
        confidence: 0.91,
      }),
    ]);
    const storage = {
      ...storageWithMemories({ indexed: [] }),
      queryMemoryIndexBatch: batch,
    } as StorageGateway & { queryMemoryIndexBatch: typeof batch };

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where did Mira leave the brass key?",
      characters: [],
      maxContext: 4096,
    });

    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-chat"]);
  });

  it("uses canonical scope ordinal as the equal-score tie break before prompt cutoffs", async () => {
    const characterMemories = Array.from({ length: 10 }, (_, index) =>
      memory({
        id: `memory-character-${index}`,
        scope: { kind: "character", id: "char-1" },
        confidence: 0,
        provenance: {
          sourceChatId: "other-chat",
          messageIds: ["message-old"],
          sceneId: null,
          characterId: "char-1",
          timestamp: "2026-07-01T10:00:00.000Z",
        },
        content: `The brass key is hidden near archive shelf ${index}.`,
      }),
    );
    const batch = vi.fn(async () => [
      ...characterMemories,
      memory({
        id: "memory-chat",
        confidence: 0.5833333333333334,
        content: "The brass key is hidden near archive shelf chat.",
      }),
    ]);
    const storage = {
      ...storageWithMemories({ indexed: [] }),
      queryMemoryIndexBatch: batch,
    } as StorageGateway & { queryMemoryIndexBatch: typeof batch };

    const result = await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-1", mode: "conversation", metadata: { enableCanonicalMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key?",
      characters: [{ id: "char-1", name: "Mira", tags: [] }],
      maxContext: 4096,
    });

    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual([
      "memory-chat",
      ...characterMemories.slice(0, 9).map((entry) => entry.id),
    ]);
  });

  it("does not query character scope for an explicitly chat-only character", async () => {
    const storage = storageWithMemories({ indexed: [] });

    await buildCanonicalMemoryContext(storage, {
      chat: { id: "chat-2", mode: "conversation", metadata: {} },
      storedMessages: [],
      latestUserInput: "Do you remember Miso?",
      characters: [{ id: "char-1", name: "Mira", tags: [], memoryPersistence: "chat" }],
      maxContext: 4096,
    });

    expect(storage.queryMemoryIndex).not.toHaveBeenCalledWith({ scope: { kind: "character", id: "char-1" } });
  });

  it("honors explicit canonical and master Memory Recall disables", async () => {
    for (const metadata of [{ enableCanonicalMemoryRecall: false }, { enableMemoryRecall: false }]) {
      const storage = storageWithMemories({ indexed: [] });

      const result = await buildCanonicalMemoryContext(storage, {
        chat: { id: "chat-2", mode: "conversation", metadata },
        storedMessages: [],
        latestUserInput: "Do you remember Miso?",
        characters: [{ id: "char-1", name: "Mira", tags: [] }],
        maxContext: 4096,
      });

      expect(result).toBeNull();
      expect(storage.queryMemoryIndex).not.toHaveBeenCalled();
    }
  });

  it("leaves story episode and arc projections to Story Continuity", async () => {
    const promise = memory({
      id: "memory-promise",
      kind: "promise",
      content: "Mara promised to return the brass key.",
    });
    const episode = storyProjection("memory-episode", "episode", "Mara found the brass key in the frozen lake.");
    const arc = storyProjection("memory-arc", "arc", "Mara and the brass key crossed the whole valley.");

    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [promise, episode, arc] }), {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [],
      latestUserInput: "Where is the brass key Mara found?",
      characters: [{ id: "char-1", name: "Mira", tags: [] }],
    });

    expect(result?.block).toContain("Mara promised to return the brass key.");
    expect(result?.block).not.toContain("frozen lake");
    expect(result?.block).not.toContain("whole valley");
    expect(result?.attributionItems.map((item) => item.sourceId)).toEqual(["memory-promise"]);
  });
});

function storyProjection(id: string, level: "episode" | "arc", content: string): CanonicalMemoryRecord {
  return memory({
    id,
    kind: level === "episode" ? "episode" : "summary",
    title: level === "episode" ? "The lake" : "The valley",
    content,
    tags: ["story-continuity", level],
    confidence: 0.9,
    payload: {
      storyProjectionVersion: 1,
      level,
      ownerChatId: "chat-1",
      coverageId: `coverage-${id}`,
      sourceFingerprint: `fingerprint-${id}`,
      messageIds: ["message-old"],
      firstMessageId: "message-old",
      lastMessageId: "message-old",
      sourceEpisodeIds: [],
      sections: {
        events: [],
        choices: [],
        relationshipShifts: [],
        promises: [],
        reveals: [],
        unresolvedHooks: [],
        currentState: [],
      },
      summarizer: { version: "story-projection-v1", completedAt: "2026-07-01T10:00:00.000Z" },
    },
  });
}

describe("long-chat recall ranking", () => {
  // A long roleplay: many saved facts name the character and reuse the story's everyday words, and the chat's
  // own messages use those words constantly. The fact the player asks about shares one rare word with the turn.
  const character = { id: "odile", name: "Odile Ferrant", tags: [] };
  const storyMessages = Array.from({ length: 40 }, (_, index) => ({
    id: `story-${index}`,
    role: index % 2 ? "assistant" : "user",
    content: `Odile Ferrant holds the barge steady on the river while the reach turns past bank ${index}.`,
    createdAt: `2026-07-01T10:${String(index).padStart(2, "0")}:00.000Z`,
  }));
  const plantMessage = {
    id: "story-eel",
    role: "user",
    content: "I can't eat eel. It closes my throat.",
    createdAt: "2026-07-01T09:00:00.000Z",
  };
  const question =
    '*Smoke drifts off a stall on the river bank as the barge slides past.* "Odile, is that eel they\'re frying?"';

  it("ranks the asked-about fact above name-heavy facts that share only common words", async () => {
    const crowd = Array.from({ length: 14 }, (_, index) =>
      memory({
        id: `memory-crowd-${index}`,
        content: `Odile Ferrant keeps the barge off the river bank at mooring ${index}.`,
        confidence: 0.95,
        payload: { importance: 0.9 },
      }),
    );
    const target = memory({
      id: "memory-eel",
      content: "Cass says eel closes Cass's throat.",
      confidence: 0.6,
    });

    const result = await buildCanonicalMemoryContext(storageWithMemories({ indexed: [...crowd, target] }), {
      chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
      storedMessages: [plantMessage, ...storyMessages, { id: "message-new", role: "user", content: question }],
      latestUserInput: question,
      characters: [character],
      maxContext: 32768,
    });

    expect(result?.attributionItems[0]).toMatchObject({
      sourceId: "memory-eel",
      metadata: expect.objectContaining({ reasons: expect.arrayContaining(["distinctive_match"]) }),
    });
  });

  it("recalls the exchange that shares the question's rare word over longer exchanges full of scenery", async () => {
    const exchange = (id: string, content: string, minute: number) => ({
      id,
      chatId: "chat-1",
      content,
      status: "active",
      messageIds: [`old-${id}`],
      createdAt: `2026-06-30T10:${String(minute).padStart(2, "0")}:00.000Z`,
      lastMessageAt: `2026-06-30T10:${String(minute).padStart(2, "0")}:00.000Z`,
    });
    const scenery = Array.from({ length: 10 }, (_, index) =>
      exchange(
        `memory-scenery-${index}`,
        `{{user}}: *I sight along the river bank from the barge at mooring ${index} and call the bearing.* ` +
          `Odile Ferrant: *She holds the barge off the bank while the smoke from the cookpot drifts past.*`,
        index,
      ),
    );
    const target = exchange(
      "memory-eel",
      '{{user}}: "I can\'t eat eel. It closes my throat." Odile Ferrant: *She nods once and takes the eel off the fire.*',
      30,
    );
    const result = await assembleGenerationPrompt(promptStorage([], [...scenery, target]), {
      chat: {
        id: "chat-1",
        mode: "roleplay",
        characterIds: ["char-1"],
        metadata: { enableMemoryRecall: true, enableCanonicalMemoryRecall: false },
      },
      storedMessages: [...storyMessages, { id: "message-new", role: "user", content: question }],
      connection: { provider: "openai", model: "qa-model" },
      request: {},
      latestUserInput: question,
    });

    const recalled = result.contextAttributionItems.filter(
      (item) => item.kind === "memory_recall" && item.status === "injected",
    );
    expect(recalled[0]?.snippet).toContain("I can't eat eel");
  });
  it("keeps the embedding relevance floor when a provider model scores the exchange", async () => {
    const unrelated = {
      id: "memory-eel",
      chatId: "chat-1",
      content: '{{user}}: "I can\'t eat eel." Odile Ferrant: *She nods.*',
      status: "active",
      messageIds: ["old-eel"],
      embedding: [0, 1],
      createdAt: "2026-06-30T10:00:00.000Z",
      lastMessageAt: "2026-06-30T10:00:00.000Z",
    };
    const result = await assembleGenerationPrompt(promptStorage([], [unrelated]), {
      chat: {
        id: "chat-1",
        mode: "roleplay",
        characterIds: ["char-1"],
        metadata: { enableMemoryRecall: true, enableCanonicalMemoryRecall: false },
      },
      storedMessages: [...storyMessages, { id: "message-new", role: "user", content: question }],
      connection: { provider: "openai", model: "qa-model" },
      request: {},
      latestUserInput: question,
      embeddingSource: { embed: async () => [[1, 0]] },
    });

    expect(
      result.contextAttributionItems.filter((item) => item.kind === "memory_recall" && item.status === "injected"),
    ).toEqual([]);
  });
});

describe("prompt assembly canonical memory integration", () => {
  it("injects a relevant story episode once, through Story Continuity", async () => {
    const promise = memory({
      id: "memory-promise",
      kind: "promise",
      content: "Mara promised to return the brass key.",
    });
    const episode = storyProjection("memory-episode", "episode", "Mara found the brass key in the frozen lake.");
    const base = storageWithMemories({ indexed: [promise, episode], fallback: [promise, episode] });
    const storage: StorageGateway = {
      ...base,
      async list<T = unknown>(): Promise<T[]> {
        return asStorageValue<T[]>([]);
      },
      async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
        if (entity === "characters" && id === "char-1") {
          return asStorageValue<T>({ id: "char-1", name: "Mira", description: "Mira core.", tags: [] });
        }
        return null;
      },
    };

    const result = await assembleGenerationPrompt(storage, {
      chat: { id: "chat-1", mode: "roleplay", characterIds: ["char-1"], metadata: { enableMemoryRecall: true } },
      storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key Mara found?" }],
      connection: { provider: "openai", model: "qa-model" },
      request: {},
      latestUserInput: "Where is the brass key Mara found?",
    });

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText.split("Mara found the brass key in the frozen lake.").length - 1).toBe(1);
    expect(promptText).toContain("Mara promised to return the brass key.");
    expect(result.contextAttributionItems).toContainEqual(
      expect.objectContaining({ kind: "story_projection", sourceId: "memory-episode", status: "injected" }),
    );
    expect(result.contextAttributionItems).not.toContainEqual(
      expect.objectContaining({ kind: "memory_recall", sourceId: "memory-episode" }),
    );
  });

  it("resolves the chat persona in transcript recall while retaining stored attribution text", async () => {
    const base = promptStorage(
      [],
      [
        {
          id: "memory-local",
          chatId: "chat-1",
          content: "{{user}} keeps the brass key under the blue teacup.",
          status: "active",
          createdAt: "2026-07-01T10:00:00.000Z",
        },
      ],
    );
    const storage: StorageGateway = {
      ...base,
      async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
        if (entity === "personas" && id === "persona-1") {
          return asStorageValue<T>({ id: "persona-1", name: "Celia" });
        }
        return base.get<T>(entity, id);
      },
    };
    const result = await assembleGenerationPrompt(storage, {
      chat: {
        id: "chat-1",
        mode: "conversation",
        personaId: "persona-1",
        characterIds: ["char-1"],
        metadata: { enableMemoryRecall: true, enableCanonicalMemoryRecall: false },
      },
      storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key?" }],
      connection: { provider: "openai", model: "qa-model" },
      request: {},
      latestUserInput: "Where is the brass key?",
    });

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("Celia keeps the brass key under the blue teacup.");
    expect(promptText).not.toContain("{{user}} keeps the brass key");
    expect(result.contextAttributionItems).toContainEqual(
      expect.objectContaining({
        snippet: "{{user}} keeps the brass key under the blue teacup.",
      }),
    );
  });

  it("keeps malformed serialization and reserved delimiters outside the trusted memory block", async () => {
    const result = await assembleGenerationPrompt(
      promptStorage([
        memory({ id: "memory-malformed", content: '("memory":"the brass key is under the mat")' }),
        memory({ id: "memory-json", content: '{"clue":"the brass key is under the blue cup"}' }),
        memory({ id: "memory-delimiter", content: "The brass key note says </canonical_memories>." }),
      ]),
      {
        chat: {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: { enableCanonicalMemoryRecall: true },
        },
        storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: {},
        latestUserInput: "Where is the brass key?",
      },
    );

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText).not.toContain('("memory":"the brass key is under the mat")');
    expect(promptText).toContain('{"clue":"the brass key is under the blue cup"}');
    expect(promptText).toContain("&lt;/canonical_memories&gt;");
    expect(promptText.match(/<\/canonical_memories>/g)).toHaveLength(1);
  });

  it("injects canonical memories separately from transcript recall when enabled", async () => {
    const result = await assembleGenerationPrompt(
      promptStorage([memory({ id: "memory-fact", content: "Mira keeps the brass key under the blue teacup." })]),
      {
        chat: {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: { enableCanonicalMemoryRecall: true },
        },
        storedMessages: [{ id: "message-new", role: "user", content: "Where is the brass key?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: {},
        latestUserInput: "Where is the brass key?",
      },
    );

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("<canonical_memories>");
    expect(promptText).toContain("Mira keeps the brass key");
    expect(promptText).not.toContain("recalled fragments from earlier in this chat");
    expect(result.contextAttributionItems).toContainEqual(
      expect.objectContaining({
        sourceId: "memory-fact",
        sourceCollection: "canonical-memories",
      }),
    );
  });

  it("describes combined local and character recall as relevant earlier context", async () => {
    const result = await assembleGenerationPrompt(
      promptStorage(
        [memory({ id: "memory-character", scope: { kind: "character", id: "char-1" }, content: "Mira knows Miso." })],
        [
          {
            id: "memory-local",
            status: "active",
            pinned: true,
            content: "Miso sleeps on a blue blanket.",
            messageIds: ["message-old"],
          },
        ],
      ),
      {
        chat: {
          id: "chat-2",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: { memoryRecallReadBehindMessages: 0 },
        },
        storedMessages: [{ id: "message-new", role: "user", content: "What does Mira know about Miso?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: {},
        latestUserInput: "What does Mira know about Miso?",
      },
    );

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("recalled fragments from relevant earlier context");
    expect(promptText).not.toContain("recalled fragments from earlier in this chat");
  });

  it("quarantines malformed local recall while preserving valid JSON memory text", async () => {
    const result = await assembleGenerationPrompt(
      promptStorage(
        [],
        [
          {
            id: "memory-malformed",
            status: "active",
            pinned: true,
            content: '("content":"Miso sleeps on the blue blanket")',
            messageIds: ["message-old"],
          },
          {
            id: "memory-json",
            status: "active",
            pinned: true,
            content: '{"fact":"Miso sleeps on the blue blanket"}',
            messageIds: ["message-old"],
          },
        ],
      ),
      {
        chat: {
          id: "chat-2",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: { memoryRecallReadBehindMessages: 0 },
        },
        storedMessages: [{ id: "message-new", role: "user", content: "Where does Miso sleep?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: {},
        latestUserInput: "Where does Miso sleep on the blue blanket?",
      },
    );

    const promptText = result.messages.map((message) => message.content).join("\n");
    expect(promptText).not.toContain('("content":"Miso sleeps on the blue blanket")');
    expect(promptText).toContain('{"fact":"Miso sleeps on the blue blanket"}');
  });

  it("recalls the active chat plus only the character answering across reusable group prompts", async () => {
    const memories = [
      memory({
        id: "memory-chat",
        scope: { kind: "chat", id: "chat-group" },
        content: "The purple ribbon marks the group's shared meeting place.",
      }),
      memory({
        id: "memory-jester",
        scope: { kind: "character", id: "jester" },
        provenance: {
          sourceChatId: null,
          messageIds: [],
          sceneId: null,
          characterId: "jester",
          timestamp: "2026-07-23T20:18:00.000Z",
        },
        content: "Jester keeps the purple ribbon inside his ledger.",
      }),
      memory({
        id: "memory-harlequin",
        scope: { kind: "character", id: "harlequin" },
        provenance: {
          sourceChatId: null,
          messageIds: [],
          sceneId: null,
          characterId: "harlequin",
          timestamp: "2026-07-23T20:19:00.000Z",
        },
        content: "Harlequin ties the purple ribbon around his wrist.",
      }),
    ];
    const semanticQuery = vi.fn(async (body: { queries: CanonicalMemoryQuery[] }) => {
      void body;
      return memories.map((candidate) => ({
        memory: candidate,
        similarity: 0.8,
        connectionId: "embedding-connection",
        provider: "openai",
        model: "text-embedding-3-small",
      }));
    });
    const storage = {
      ...groupPromptStorage(memories),
      querySemanticMemories: semanticQuery,
    } as StorageGateway;
    const sharedInput = {
      chat: {
        id: "chat-group",
        mode: "conversation",
        characterIds: ["jester", "harlequin"],
        metadata: { enableCanonicalMemoryRecall: true },
      },
      storedMessages: [{ id: "message-new", role: "user", content: "Who remembers the purple ribbon?" }],
      connection: { id: "generation-connection", provider: "openai", model: "qa-model" },
      latestUserInput: "Who remembers the purple ribbon?",
    };

    const jester = await assembleGenerationPrompt(storage, {
      ...sharedInput,
      request: { forCharacterId: "jester" },
    });
    const harlequin = await assembleGenerationPrompt(storage, {
      ...sharedInput,
      request: { forCharacterId: "harlequin" },
      reusableContext: jester.reusableContext,
    });
    const canonicalIds = (result: typeof jester) =>
      result.contextAttributionItems
        .filter((item) => item.sourceCollection === "canonical-memories")
        .map((item) => item.sourceId);

    expect.soft(jester.characters[0]?.id).toBe("jester");
    expect.soft(canonicalIds(jester)).toEqual(expect.arrayContaining(["memory-chat", "memory-jester"]));
    expect.soft(canonicalIds(jester)).not.toContain("memory-harlequin");
    expect.soft(harlequin.characters[0]?.id).toBe("harlequin");
    expect.soft(canonicalIds(harlequin)).toEqual(expect.arrayContaining(["memory-chat", "memory-harlequin"]));
    expect.soft(canonicalIds(harlequin)).not.toContain("memory-jester");
    expect.soft(semanticQuery).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        queries: [{ scope: { kind: "chat", id: "chat-group" } }, { scope: { kind: "character", id: "jester" } }],
      }),
    );
    expect.soft(semanticQuery).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        queries: [{ scope: { kind: "chat", id: "chat-group" } }, { scope: { kind: "character", id: "harlequin" } }],
      }),
    );
  });

  describe("memories that expire", () => {
    const HOUR = 3_600_000;
    const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
    const moment = (payload: Record<string, unknown>, sourceChatId = "chat-1") =>
      memory({
        id: "moment",
        content: "Rook is tired after the brass key hunt.",
        scope: { kind: "character", id: "char-1" },
        provenance: { sourceChatId, messageIds: ["old"], timestamp: at(-2) },
        payload: { automatic: true, saidOn: "2026-12-08", ...payload },
      });
    const recall = async (row: CanonicalMemoryRecord, metadata: JsonRecord = {}) =>
      (
        await buildCanonicalMemoryContext(storageWithMemories({ indexed: [row] }), {
          chat: { id: "chat-1", mode: "conversation", metadata: { enableMemoryRecall: true, ...metadata } },
          storedMessages: [],
          latestUserInput: "brass key",
          characters: [{ id: "char-1", name: "Mira", tags: [] }],
        })
      )?.block ?? "";

    it("recalls a passing memory in its own chat, with the day it was said", async () => {
      const block = await recall(moment({ lifespan: "passing", expiresAt: at(1) }));
      expect(block).toContain("Rook is tired after the brass key hunt. (said 2026-12-08)");
    });

    it("leaves an expired memory out before anything has put it away", async () => {
      expect(await recall(moment({ lifespan: "passing", expiresAt: at(-1) }))).toBe("");
      expect(await recall(moment({ lifespan: "dated", expiresOn: "2026-12-10", expiresAt: at(-1) }))).toBe("");
    });

    it("keeps a passing memory out of other chats, but lets a dated one follow the character", async () => {
      expect(await recall(moment({ lifespan: "passing", expiresAt: at(1) }, "chat-2"))).toBe("");
      const dated = await recall(moment({ lifespan: "dated", expiresOn: "2026-12-10", expiresAt: at(1) }, "chat-2"));
      expect(dated).toContain("(said 2026-12-08, for 2026-12-10)");
    });

    it("keeps an open scene's moments until the scene ends", async () => {
      const old = moment({ lifespan: "passing", expiresAt: at(-500) });
      expect(await recall(old, { sceneStatus: "active" })).toContain("Rook is tired");
      expect(await recall(old, { sceneStatus: "concluded" })).toBe("");
    });

    it("recalls a lasting memory at any age, without a date", async () => {
      const block = await recall(moment({ lifespan: "lasting", saidOn: undefined }, "chat-2"));
      expect(block).toContain("- Rook is tired after the brass key hunt.\n");
    });
  });

  it("boosts hybrid semantic + distinctive consensus hits via reciprocal rank fusion", async () => {
    const hybridHit = memory({
      id: "mem-hybrid",
      content: "Cass read the ninth notch on the gauge board at Marrow Lock.",
    });
    const semanticOnly = memory({
      id: "mem-semantic-only",
      content: "The canal lock water levels rose steadily after the autumn rain.",
    });
    const result = await buildCanonicalMemoryContext(
      storageWithMemories({
        indexed: [hybridHit, semanticOnly],
        semantic: [
          { memory: semanticOnly, similarity: 0.72, connectionId: "embed-1", provider: "local", model: "bge-small" },
          { memory: hybridHit, similarity: 0.65, connectionId: "embed-1", provider: "local", model: "bge-small" },
        ],
      }),
      {
        chat: { id: "chat-1", mode: "roleplay", metadata: { enableMemoryRecall: true } },
        storedMessages: [
          { id: "m-bg-1", role: "assistant", content: "The canal water was calm all morning." },
          { id: "m-bg-2", role: "user", content: "We checked the canal water again." },
        ],
        latestUserInput: "What did the gauge board say at Marrow Lock?",
        characters: [{ id: "char-1", name: "Odile", tags: [] }],
        connectionId: "embed-1",
      },
    );

    expect(result).not.toBeNull();
    expect(result!.block.indexOf("ninth notch")).toBeGreaterThan(-1);
    expect(result!.block.indexOf("ninth notch")).toBeLessThan(result!.block.indexOf("canal lock water levels"));
    const hybridAttr = result!.attributionItems.find((item) => item.sourceId === "mem-hybrid");
    expect((hybridAttr?.metadata as { reasons?: string[] } | undefined)?.reasons).toContain("hybrid_rrf");
  });
});
