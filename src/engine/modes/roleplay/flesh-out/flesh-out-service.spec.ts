import { describe, expect, it, vi } from "vitest";

import type { LlmGateway, LlmRequest } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { fleshOutReply } from "./flesh-out-service";

const REPLY =
  'I close the gap before she can step back, and kiss her, slow, while my hand finds the letter in her coat. "Mine," I murmur against her mouth.';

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
    { id: "m1", role: "assistant", content: "Mara takes the letter back." },
    { id: "m2", role: "user", content: "I narrow my eyes at her." },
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

const ask = (h: ReturnType<typeof harness>, sketch = "kiss her, take the letter") =>
  fleshOutReply({ storage: h.storage, llm: h.llm }, { chatId: "chat-1", sketch });

describe("fleshOutReply", () => {
  it("returns the fuller reply and sends the sketch", async () => {
    const h = harness([`\n${REPLY}\n`]);

    await expect(ask(h)).resolves.toBe(REPLY);
    expect(h.requests).toHaveLength(1);
    expect(String(h.requests[0]?.messages.at(-1)?.content)).toContain("kiss her, take the letter");
  });

  it("takes off a speaker label or code fence the model adds anyway", async () => {
    await expect(ask(harness([`Chai: ${REPLY}`]))).resolves.toBe(REPLY);
    await expect(ask(harness([`**Chai:** ${REPLY}`]))).resolves.toBe(REPLY);
    await expect(ask(harness([`\`\`\`\n${REPLY}\n\`\`\``]))).resolves.toBe(REPLY);
  });

  // Same call as the scene coach: no thinking (it ate the 900-token budget), one roomier retry when empty.
  it("asks the model not to think and retries once when the answer comes back empty", async () => {
    const h = harness(["", REPLY]);

    await expect(ask(h)).resolves.toBe(REPLY);
    expect(h.requests.map((request) => request.parameters)).toMatchObject([
      { maxTokens: 900, reasoningEffort: "none" },
      { maxTokens: 4996, reasoningEffort: "none" },
    ]);
  });

  it("refuses an empty sketch without calling the model", async () => {
    const h = harness([REPLY]);

    await expect(ask(h, "   ")).rejects.toMatchObject({ code: "empty_sketch" });
    expect(h.requests).toHaveLength(0);
  });

  it("uses the chat's connection, or the Flesh it out route when one is set", async () => {
    const plain = harness([REPLY]);
    await ask(plain);
    expect(plain.requests[0]?.connectionId).toBe("writer");

    const routed = harness([REPLY], {}, { "model-routing": { value: { routes: { fleshOut: "cheap" } } } });
    await ask(routed);
    expect(routed.requests[0]?.connectionId).toBe("cheap");
  });

  it("never sends campaign plans", async () => {
    const h = harness([REPLY], { metadata: { roleplayCampaign: { secret: "THE TWIST" } } });

    await ask(h);

    expect(JSON.stringify(h.requests)).not.toContain("THE TWIST");
  });

  it("rejects missing and non-roleplay chats", async () => {
    const missing = harness([]);
    await expect(
      fleshOutReply({ storage: missing.storage, llm: missing.llm }, { chatId: "gone", sketch: "nod" }),
    ).rejects.toMatchObject({ code: "chat_not_found" });

    const conversation = harness([], { mode: "conversation" });
    await expect(ask(conversation)).rejects.toMatchObject({ code: "not_roleplay" });
    expect(conversation.requests).toHaveLength(0);
  });

  it("says when the chat has no connection", async () => {
    await expect(ask(harness([], { connectionId: "" }))).rejects.toMatchObject({
      code: "connection_unavailable",
      message: "Pick a connection for this chat first.",
    });
  });

  it("rejects an empty answer, reports a failed call, and writes nothing", async () => {
    const empty = harness(["  \n "]);
    await expect(ask(empty)).rejects.toMatchObject({ code: "invalid_output" });
    expect(chatWrites(empty.storage)).toEqual([]);

    const failed = harness([]);
    vi.mocked(failed.llm.complete).mockRejectedValueOnce(new Error("rate limited"));
    await expect(ask(failed)).rejects.toMatchObject({ code: "model_failed", message: "rate limited" });
  });

  it("writes nothing to the chat on success", async () => {
    const h = harness([REPLY]);

    await ask(h);

    expect(chatWrites(h.storage)).toEqual([]);
  });
});
