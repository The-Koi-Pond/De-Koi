import { describe, expect, it } from "vitest";

import type { StorageGateway } from "../../capabilities/storage";
import type { FanficState, FanficVoiceSheet } from "../../contracts/types/fanfic";
import { createFanficState, defaultFanficRequest } from "./request";
import { saveFanficRequest } from "./request-save";

const voice: FanficVoiceSheet = {
  name: "Pierrot",
  speech: "Courtly.",
  neverSays: [],
  motives: "Love.",
  quotes: [{ text: "I'm going to take you from him.", source: "Wiki", url: "https://example.com/pierrot" }],
};

function storageWith(fanfic: FanficState | null) {
  const records: Record<string, Record<string, unknown>> = {
    "chat-1": {
      id: "chat-1",
      mode: "fanfic",
      connectionId: "conn-1",
      characterIds: [],
      metadata: fanfic ? { fanfic } : {},
    },
  };
  const storage = {
    async get<T = unknown>(_entity: string, id: string): Promise<T | null> {
      return (records[id] ?? null) as T | null;
    },
    async update<T = unknown>(_entity: string, id: string, patch: Record<string, unknown>): Promise<T> {
      records[id] = { ...records[id], ...patch };
      return records[id] as T;
    },
    async patchChatMetadata<T = unknown>(chatId: string, patch: Record<string, unknown>): Promise<T> {
      records[chatId] = { ...records[chatId], metadata: { ...(records[chatId]?.metadata as object), ...patch } };
      return records[chatId] as T;
    },
  } as unknown as StorageGateway;
  return { storage, records };
}

const request = { ...defaultFanficRequest(), fandom: "The Freak Circus", characters: ["Pierrot"], research: true };

describe("saveFanficRequest on an edited request", () => {
  // REQ: finding 3. Editing the request starts planning over but keeps the requester's voice sheets and banned phrases.
  it("keeps voice sheets and banned phrases, and drops the outline and research made from the old request", async () => {
    const saved: FanficState = {
      ...createFanficState(request),
      outline: { title: "Old", summary: "", chapters: [{ number: 1, title: "One", summary: "Beats." }] },
      research: { notes: "Old notes.", sources: [], fromWeb: false },
      voices: [voice],
      bannedPhrases: ["a beat passed"],
    };
    const { storage, records } = storageWith(saved);

    const state = await saveFanficRequest(storage, {
      chatId: "chat-1",
      request: { ...request, prompt: "A new idea." },
      connectionId: "conn-1",
      characterIds: [],
    });

    const stored = (records["chat-1"]!.metadata as { fanfic: FanficState }).fanfic;
    expect(stored).toEqual(state);
    expect(stored.request.prompt).toBe("A new idea.");
    expect(stored).toMatchObject({ outline: null, outlineApproved: false, research: null });
    expect(stored.voices).toEqual([voice]);
    expect(stored.bannedPhrases).toEqual(["a beat passed"]);
  });

  it("saves a first request with nothing carried over", async () => {
    const { storage } = storageWith(null);
    const state = await saveFanficRequest(storage, {
      chatId: "chat-1",
      request,
      connectionId: "conn-1",
      characterIds: [],
    });
    expect(state).toEqual(createFanficState(request));
  });
});
