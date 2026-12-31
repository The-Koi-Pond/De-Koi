import { describe, expect, it } from "vitest";

import type { LlmGateway, LlmRequest } from "../../capabilities/llm";
import type { StorageEntity, StorageGateway } from "../../capabilities/storage";
import { readFanficDraftRequest, readFanficSource, startFanficFromChat } from "./from-chat";
import { readFanficLink, readFanficLinkedChatIds } from "./links";
import { defaultFanficRequest } from "./request";
import { saveFanficRequest } from "./request-save";

const draft = {
  fandom: "Original Work",
  existingCanon: false,
  characters: ["Vex", "Rook"],
  relationships: ["Rook/Vex"],
  rating: "mature",
  warnings: ["graphic_violence", "not_a_warning"],
  tags: ["Enemies to Lovers"],
  setting: "canon",
  settingNotes: "A floating city. Rook is a smuggler with a debt.",
  pov: "third_limited",
  povCharacter: "Rook",
  chapterCount: 40,
  prompt: "Rook steals Vex's map, they get caught together, and the chat stops as the city falls.",
  adultsConfirmed: true,
};

const tranceMetadata = {
  trance: {
    version: 1,
    request: {
      moods: ["tired"],
      moodNote: "long shift",
      idea: "the lighthouse lamp",
      pitch: { title: "Lamp Watch", summary: "Breathe with the lens.", sample: [] },
    },
    script: {
      lines: [
        { phase: "pretalk", text: "Sit, little moth." },
        { phase: "pretalk", text: "The lamp does the work tonight." },
        { phase: "induction", text: "In while it sweeps the water." },
        { phase: "wake", text: "Three, two, one. Awake." },
      ],
    },
    runs: [{ finishedBy: "completed", rating: 8, fullyAwake: true, note: "the stairs bit helped" }],
  },
};

function setup(
  options: {
    mode?: string;
    messages?: Record<string, unknown>[];
    maxContext?: number;
    metadata?: Record<string, unknown>;
  } = {},
) {
  const chats = new Map<string, Record<string, unknown>>([
    [
      "rp",
      {
        id: "rp",
        name: "Sky Heist",
        mode: options.mode ?? "roleplay",
        characterIds: ["vex"],
        personaId: "me",
        connectionId: "rp-conn",
        metadata: options.metadata ?? {
          activeLorebookIds: ["city-lore"],
          summary: "Earlier, Rook lost a bet to Vex.",
        },
      },
    ],
  ]);
  const messages = options.messages ?? [
    {
      id: "1",
      chatId: "rp",
      role: "assistant",
      characterId: "vex",
      content: "Give back the map.",
      createdAt: "2026-01-01T00:00:01Z",
    },
    { id: "2", chatId: "rp", role: "user", content: "Make me.", createdAt: "2026-01-01T00:00:02Z" },
    {
      id: "3",
      chatId: "rp",
      role: "narrator",
      content: "Scene so far: they were caught.",
      extra: { hiddenFromUser: true },
      createdAt: "2026-01-01T00:00:03Z",
    },
  ];
  const created: Record<string, unknown>[] = [];
  const storage = {
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "chats") return (chats.get(id) ?? null) as T | null;
      if (entity === "connections" && id === "rp-conn") {
        return { id, provider: "openai", maxContext: options.maxContext ?? 0 } as T;
      }
      if (entity === "characters" && id === "vex")
        return { id, data: { name: "Vex", description: "A cartographer." } } as T;
      if (entity === "personas" && id === "me") return { id, data: { name: "Rook", description: "A smuggler." } } as T;
      return null;
    },
    async list<T = unknown>(): Promise<T[]> {
      return [];
    },
    async listChatMessages<T = unknown>(chatId: string): Promise<T[]> {
      return messages.filter((message) => message.chatId === chatId) as T[];
    },
    async create<T = unknown>(_entity: StorageEntity, value: Record<string, unknown>): Promise<T> {
      const row = { id: `fic-${created.length + 1}`, ...value };
      created.push(row);
      chats.set(row.id, row);
      return row as T;
    },
    async patchChatMetadata(id: string, patch: Record<string, unknown>) {
      const row = chats.get(id);
      if (row) chats.set(id, { ...row, metadata: { ...(row.metadata as Record<string, unknown>), ...patch } });
    },
  } as unknown as StorageGateway;
  return { storage, created, chats };
}

function llmReplying(...replies: string[]) {
  const requests: LlmRequest[] = [];
  const llm = {
    async complete(request: LlmRequest) {
      requests.push(request);
      return replies[Math.min(requests.length - 1, replies.length - 1)]!;
    },
  } as unknown as LlmGateway;
  return { llm, requests };
}

describe("making a fic from a chat", () => {
  it("drafts the request from the chat on the chat's model and opens a new fic with it", async () => {
    const { storage, created, chats } = setup();
    const { llm, requests } = llmReplying(JSON.stringify(draft));
    const fic = await startFanficFromChat({ storage, llm }, { chatId: "rp" });

    expect(requests[0]!.connectionId).toBe("rp-conn");
    const prompt = requests[0]!.messages.map((message) => message.content).join("\n");
    expect(prompt).toContain("Vex: A cartographer.");
    expect(prompt).toContain("## The user's character\nRook: A smuggler.");
    expect(prompt).toContain("Earlier, Rook lost a bet to Vex.");
    expect(prompt).toContain(
      "Vex: Give back the map.\n\nRook: Make me.\n\n(Story note) Scene so far: they were caught.",
    );

    expect(created).toHaveLength(1);
    expect(fic).toMatchObject({
      name: "Sky Heist (fic)",
      mode: "fanfic",
      characterIds: ["vex"],
      personaId: "me",
      connectionId: "rp-conn",
    });
    const metadata = fic.metadata as Record<string, unknown>;
    expect(metadata.activeLorebookIds).toEqual(["city-lore"]);
    expect(readFanficSource(metadata)).toEqual({ version: 1, chatId: "rp", mode: "roleplay", name: "Sky Heist" });
    const request = readFanficDraftRequest(metadata)!;
    expect(request).toMatchObject({
      fandom: "Original Work",
      characters: ["Vex", "Rook"],
      relationships: ["Rook/Vex"],
      rating: "mature",
      warnings: ["graphic_violence"],
      povCharacter: "Rook",
      chapterCount: 12,
      research: false,
      reviewOutline: true,
    });
    // A canon setting has no notes box in the form, so no hidden notes go in.
    expect(request.settingNotes).toBe("");
    // Only the requester can confirm that everyone is an adult.
    expect(request.adultsConfirmed).toBe(false);
    expect(request.prompt).toContain("the city falls");
    // The fic and the roleplay are linked both ways.
    expect(readFanficLinkedChatIds(chats.get(String(fic.id))!.metadata)).toEqual(["rp"]);
    expect(readFanficLink(chats.get("rp")!.metadata)).toBe(String(fic.id));
  });

  it("asks once more when the reply isn't a request", async () => {
    const { storage } = setup();
    const { llm, requests } = llmReplying("Sure! Here's a summary.", JSON.stringify(draft));
    await startFanficFromChat({ storage, llm }, { chatId: "rp" });
    expect(requests).toHaveLength(2);
  });

  it("keeps the newest messages when a long chat doesn't fit, and says how many were left out", async () => {
    const messages = Array.from({ length: 60 }, (_, index) => ({
      id: String(index),
      chatId: "rp",
      role: index % 2 ? "user" : "assistant",
      characterId: "vex",
      content: `Line ${index} ${"x".repeat(400)}`,
      createdAt: `2026-01-01T00:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}Z`,
    }));
    const { storage } = setup({ messages, maxContext: 12_000 });
    const { llm, requests } = llmReplying(JSON.stringify(draft));
    await startFanficFromChat({ storage, llm }, { chatId: "rp" });
    const prompt = requests[0]!.messages[1]!.content;
    expect(prompt).toContain("Line 59");
    expect(prompt).not.toContain("Line 0 ");
    expect(prompt).toMatch(/the first \d+ messages are left out/);
  });

  it("spins a fic off into a sequel fic from its canon chapters, unlinked", async () => {
    const ficSetup = setup({
      mode: "fanfic",
      metadata: {
        activeLorebookIds: ["city-lore"],
        fanfic: {
          version: 1,
          request: { ...defaultFanficRequest(), fandom: "Skyfall", characters: ["Vex", "Rook"], rating: "mature" },
          outline: {
            title: "The Sky Heist",
            summary: "Rook steals the map.",
            chapters: [{ number: 1, title: "The Fall", summary: "The city falls into the clouds." }],
          },
        },
      },
      messages: [
        { id: "1", chatId: "rp", role: "user", content: "Write chapter 1", createdAt: "2026-01-01T00:00:01Z" },
        {
          id: "2",
          chatId: "rp",
          role: "assistant",
          content: "The city fell into the clouds.",
          createdAt: "2026-01-01T00:00:02Z",
        },
      ],
    });
    const { llm, requests } = llmReplying(JSON.stringify(draft));
    const sequel = await startFanficFromChat({ storage: ficSetup.storage, llm }, { chatId: "rp" });

    const [system, user] = requests[0]!.messages;
    expect(system!.content).toContain("sequel or spin-off fanfic");
    expect(user!.content).toContain("Fandom: Skyfall");
    expect(user!.content).toContain("The city fell into the clouds.");
    expect(user!.content).not.toContain("Write chapter 1");
    expect(sequel).toMatchObject({ name: "The Sky Heist (sequel)", mode: "fanfic", characterIds: ["vex"] });
    expect(readFanficSource(sequel.metadata)).toMatchObject({ chatId: "rp", mode: "fanfic", name: "The Sky Heist" });
    expect(readFanficLinkedChatIds(ficSetup.chats.get(String(sequel.id))!.metadata)).toEqual([]);

    const emptyFic = setup({ mode: "fanfic", messages: [] });
    await expect(startFanficFromChat({ storage: emptyFic.storage, llm }, { chatId: "rp" })).rejects.toThrow(
      "This fic has no chapters yet",
    );
  });

  it("refuses unknown modes, comment threads, and a chat with nothing in it yet", async () => {
    const unknown = setup({ mode: "other" });
    await expect(
      startFanficFromChat({ storage: unknown.storage, llm: llmReplying("{}").llm }, { chatId: "rp" }),
    ).rejects.toThrow("Only chats, roleplays, scripts and fics can be turned into a fic.");
    const comment = setup({ mode: "fanfic" });
    comment.chats.get("rp")!.ownerChatId = "parent-fic";
    await expect(
      startFanficFromChat({ storage: comment.storage, llm: llmReplying("{}").llm }, { chatId: "rp" }),
    ).rejects.toThrow("Only chats, roleplays, scripts and fics can be turned into a fic.");
    const empty = setup({ messages: [] });
    await expect(
      startFanficFromChat({ storage: empty.storage, llm: llmReplying("{}").llm }, { chatId: "rp" }),
    ).rejects.toThrow("There's nothing in this chat to turn into a fic yet.");
  });

  it("retells a trance session as a fic, not linked to it", async () => {
    const { storage, chats } = setup({ mode: "trance", messages: [], metadata: tranceMetadata });
    const { llm, requests } = llmReplying(JSON.stringify(draft));
    const fic = await startFanficFromChat({ storage, llm }, { chatId: "rp" });

    const [system, user] = requests[0]!.messages;
    expect(system!.content).toContain("A hypnosis session (a character guiding the user's character into trance");
    expect(system!.content).toContain('prefer "second" for scripts and hypnosis sessions');
    expect(user!.content).toContain("Vex (pretalk): Sit, little moth. The lamp does the work tonight.");
    expect(user!.content).toContain("Rook: (After the session) I finished the session; felt 8/10");
    expect(readFanficSource(fic.metadata)).toMatchObject({ chatId: "rp", mode: "trance" });
    expect(readFanficDraftRequest(fic.metadata)).toMatchObject({ pov: "second", povCharacter: "" });
    expect(readFanficLinkedChatIds(chats.get(String(fic.id))!.metadata)).toEqual([]);

    const unwritten = setup({ mode: "trance", messages: [], metadata: { trance: { script: null } } });
    await expect(startFanficFromChat({ storage: unwritten.storage, llm }, { chatId: "rp" })).rejects.toThrow(
      "This session hasn't been written yet",
    );
  });

  it("inherits the active persona id when a source trance session had personaId unset", async () => {
    const { storage, chats } = setup({ mode: "trance", messages: [], metadata: tranceMetadata });
    chats.get("rp")!.personaId = null;
    storage.list = async <T = unknown>(entity: StorageEntity): Promise<T[]> =>
      (entity === "personas"
        ? [{ id: "active-me", name: "Chai", isActive: true, description: "They/them." }]
        : []) as T[];
    const { llm } = llmReplying(JSON.stringify(draft));

    const fic = await startFanficFromChat({ storage, llm }, { chatId: "rp" });

    expect(fic.personaId).toBe("active-me");
  });

  it("is no draft for an ordinary fic", () => {
    expect(readFanficDraftRequest({ fanfic: {} })).toBeNull();
    expect(readFanficSource({})).toBeNull();
  });

  it("ends the draft once the request is saved", async () => {
    const patches: Record<string, unknown>[] = [];
    const storage = {
      async get() {
        return { id: "fic", mode: "fanfic", connectionId: null, characterIds: [] };
      },
      async update() {},
      async patchChatMetadata(_id: string, patch: Record<string, unknown>) {
        patches.push(patch);
      },
    } as unknown as StorageGateway;
    await saveFanficRequest(storage, {
      chatId: "fic",
      request: defaultFanficRequest(),
      connectionId: "c",
      characterIds: [],
    });
    expect(patches[0]).toMatchObject({ fanficDraftRequest: null });
    expect(readFanficDraftRequest(patches[0])).toBeNull();
  });
});
