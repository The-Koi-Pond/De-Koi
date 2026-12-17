import { describe, expect, it, vi } from "vitest";

import type { LlmGateway, LlmRequest } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { askRoleplayCoach, RoleplayCoachError } from "./coach-service";

const NOTE =
  "You say yes to everything Mara asks. What does Chai actually want out of this trip? Try refusing one part of the plan.";

function harness(
  responses: string[],
  chatOverrides: Record<string, unknown> = {},
  settings: Record<string, unknown> = {},
) {
  const chat: Record<string, unknown> = {
    id: "chat-1",
    mode: "roleplay",
    connectionId: "writer",
    characterIds: ["mara"],
    personaId: "chai",
    metadata: {},
    ...chatOverrides,
  };
  const messages = [
    { id: "m1", role: "assistant", content: "Mara asks you to carry a letter." },
    { id: "m2", role: "user", content: "Sure." },
  ];
  const connections: Record<string, Record<string, unknown>> = {
    writer: { id: "writer", name: "Writer", model: "big", enabled: true },
    cheap: { id: "cheap", name: "Cheap", model: "small", enabled: true },
  };
  const requests: LlmRequest[] = [];
  const storage = {
    get: vi.fn(async (entity: string, id: string) => {
      if (entity === "chats") return id === chat.id ? chat : null;
      if (entity === "characters") return { id, data: { name: "Mara", description: "A ferrywoman." } };
      if (entity === "personas") return { id, name: "Chai", description: "A courier." };
      if (entity === "connections") return connections[id] ?? null;
      if (entity === "app-settings") return settings[id] ?? null;
      return null;
    }),
    list: vi.fn(async (entity: string) => (entity === "connections" ? Object.values(connections) : [])),
    listChatMessages: vi.fn(async () => messages),
    queryMemories: vi.fn(async () => []),
    queryKnowledgeEdges: vi.fn(async () => []),
    create: vi.fn(async (_entity: string, value: Record<string, unknown>) => value),
    update: vi.fn(async (_entity: string, _id: string, value: Record<string, unknown>) => value),
    updateChatIfUnchanged: vi.fn(),
    createChatMessage: vi.fn(),
    updateChatMessage: vi.fn(),
  } as unknown as StorageGateway;
  const queue = [...responses];
  const llm = {
    complete: vi.fn(async (request: LlmRequest) => {
      requests.push(request);
      return queue.shift() ?? "";
    }),
  } as unknown as LlmGateway;
  return { storage, llm, requests };
}

/** Writes other than the Helper Models run note, which every helper keeps in app settings. */
function chatWrites(storage: StorageGateway) {
  const mocks = storage as unknown as Record<string, { mock: { calls: unknown[][] } }>;
  const outsideSettings = (name: string) => mocks[name]!.mock.calls.filter((call) => call[0] !== "app-settings");
  return [
    ...outsideSettings("create"),
    ...outsideSettings("update"),
    ...mocks.updateChatIfUnchanged!.mock.calls,
    ...mocks.createChatMessage!.mock.calls,
    ...mocks.updateChatMessage!.mock.calls,
  ];
}

describe("askRoleplayCoach", () => {
  it("returns the coach's note as plain text", async () => {
    const h = harness([`\n  ${NOTE}  \n`]);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).resolves.toEqual({
      verdict: null,
      text: NOTE,
    });
    expect(h.requests).toHaveLength(1);
  });

  it("takes the verdict line off the note", async () => {
    const h = harness([`VERDICT: tweak\n${NOTE}`]);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).resolves.toEqual({
      verdict: "tweak",
      text: NOTE,
    });
  });

  it.each([
    ["**Verdict:** Nothing to fix\n\nThe pause before you answer works.", "nothing"],
    ["verdict - worth fixing\nYou agree to everything.", "fix"],
    ["VERDICT: small tweak.\nCut the last line.", "tweak"],
    ["Verdict: NOTHING\nThat's a strong refusal.", "nothing"],
  ])("reads the verdict the way models write it: %j", async (answer, verdict) => {
    const h = harness([answer]);

    const note = await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(note.verdict).toBe(verdict);
    expect(note.text).not.toMatch(/verdict/i);
    expect(note.text.length).toBeGreaterThan(0);
  });

  it("rejects a verdict with no note", async () => {
    const h = harness(["VERDICT: nothing\n\n"]);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).rejects.toMatchObject({
      code: "invalid_output",
    });
  });

  it("drops markdown headings, labels and bold the model adds anyway", async () => {
    const h = harness(["## Scene coach\n**What I see:** You say yes a lot.\n\nTry saying no once."]);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).resolves.toEqual({
      verdict: null,
      text: "You say yes a lot.\n\nTry saying no once.",
    });
  });

  it("uses the chat's connection when no route is set", async () => {
    const h = harness([NOTE]);

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(h.requests[0]?.connectionId).toBe("writer");
  });

  it("runs a random-pool chat on the random pool", async () => {
    const h = harness([NOTE], { connectionId: "random" });

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(h.requests[0]?.connectionId).toBe("random");
  });

  it("uses the coach route when one is set", async () => {
    const h = harness([NOTE], {}, { "model-routing": { value: { routes: { coach: "cheap" } } } });

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(h.requests[0]?.connectionId).toBe("cheap");
  });

  it("sends the draft, the previous note and the chat's brief", async () => {
    const h = harness([NOTE], { metadata: { roleplayCoachBrief: "Critique like Hemingway." } });

    await askRoleplayCoach(
      { storage: h.storage, llm: h.llm },
      { chatId: "chat-1", draft: "I nod quietly.", previous: "Say no to Mara once." },
    );

    const user = String(h.requests[0]?.messages.at(-1)?.content);
    expect(user).toContain("I nod quietly.");
    expect(user).toContain("Say no to Mara once.");
    expect(user).toContain("another take");
    expect(user).toContain("Critique like Hemingway.");
  });

  it("never sends campaign plans", async () => {
    const h = harness([NOTE], { metadata: { roleplayCampaign: { secret: "THE TWIST" } } });

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(JSON.stringify(h.requests)).not.toContain("THE TWIST");
  });

  it("rejects missing and non-roleplay chats", async () => {
    const missing = harness([]);
    await expect(
      askRoleplayCoach({ storage: missing.storage, llm: missing.llm }, { chatId: "gone" }),
    ).rejects.toMatchObject({ code: "chat_not_found" });

    const conversation = harness([], { mode: "conversation" });
    const error = await askRoleplayCoach(
      { storage: conversation.storage, llm: conversation.llm },
      { chatId: "chat-1" },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RoleplayCoachError);
    expect(error).toMatchObject({ code: "not_roleplay" });
    expect(conversation.requests).toHaveLength(0);
  });

  it("says when the chat has no connection", async () => {
    const h = harness([], { connectionId: "" });

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).rejects.toMatchObject({
      code: "connection_unavailable",
      message: "Pick a connection for this chat first.",
    });
  });

  it("rejects an empty answer and writes nothing", async () => {
    const h = harness(["   \n  "]);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).rejects.toMatchObject({
      code: "invalid_output",
    });
    expect(chatWrites(h.storage)).toEqual([]);
  });

  it("reports a failed model call", async () => {
    const h = harness([]);
    vi.mocked(h.llm.complete).mockRejectedValueOnce(new Error("rate limited"));

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).rejects.toMatchObject({
      code: "model_failed",
      message: "rate limited",
    });
  });

  // On thinking models the thinking shares the 600-token budget and used it all, so the coach came back empty.
  it("asks the model not to think, and lets Stop cancel the call", async () => {
    const h = harness([NOTE]);
    const controller = new AbortController();

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" }, controller.signal);

    expect(h.requests[0]?.parameters).toMatchObject({ temperature: 0.8, maxTokens: 600, reasoningEffort: "none" });
    expect(vi.mocked(h.llm.complete).mock.calls[0]?.slice(1)).toEqual([controller.signal, { cancelOnAbort: true }]);
  });

  it.each([
    ["an empty-answer error", new Error("Provider returned reasoning but no final assistant text.")],
    ["a blank answer", "  "],
  ])("retries once with room to think after %s", async (_label, first) => {
    const h = harness([]);
    const complete = vi.mocked(h.llm.complete);
    if (typeof first === "string") complete.mockResolvedValueOnce(first);
    else complete.mockRejectedValueOnce(first);
    complete.mockResolvedValueOnce(NOTE);

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).resolves.toEqual({
      verdict: null,
      text: NOTE,
    });
    expect(complete.mock.calls.map(([request]) => request.parameters?.maxTokens)).toEqual([600, 4696]);
  });

  it("does not retry other failures", async () => {
    const h = harness([NOTE]);
    vi.mocked(h.llm.complete).mockRejectedValueOnce(new Error("HTTP 401"));

    await expect(askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" })).rejects.toMatchObject({
      code: "model_failed",
    });
    expect(h.llm.complete).toHaveBeenCalledTimes(1);
  });

  it("writes nothing on success", async () => {
    const h = harness([NOTE]);

    await askRoleplayCoach({ storage: h.storage, llm: h.llm }, { chatId: "chat-1" });

    expect(chatWrites(h.storage)).toEqual([]);
  });
});
