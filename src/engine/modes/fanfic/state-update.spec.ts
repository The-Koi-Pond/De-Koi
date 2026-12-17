import { describe, expect, it } from "vitest";

import type { StorageGateway } from "../../capabilities/storage";
import type { FanficState, FanficVoiceSheet } from "../../contracts/types/fanfic";
import { createFanficState, defaultFanficRequest } from "./request";
import { updateFanficState } from "./state-update";

const voice: FanficVoiceSheet = { name: "Pierrot", speech: "Courtly.", neverSays: [], motives: "Love.", quotes: [] };

function storageWith(fanfic: FanficState | null) {
  const records: Record<string, Record<string, unknown>> = {
    "chat-1": { id: "chat-1", mode: "fanfic", metadata: fanfic ? { fanfic } : {} },
  };
  const storage = {
    async get<T = unknown>(_entity: string, id: string): Promise<T | null> {
      return (records[id] ?? null) as T | null;
    },
    async patchChatMetadata<T = unknown>(chatId: string, patch: Record<string, unknown>): Promise<T> {
      records[chatId] = { ...records[chatId], metadata: { ...(records[chatId]?.metadata as object), ...patch } };
      return records[chatId] as T;
    },
  } as unknown as StorageGateway;
  return { storage, records };
}

describe("updateFanficState", () => {
  // REQ: finding 13. A screen save changes only its own field on top of what storage holds now.
  it("keeps voice sheets saved after the screen's copy was read when the auto-polish switch is toggled", async () => {
    const cached = createFanficState({
      ...defaultFanficRequest(),
      fandom: "The Freak Circus",
      characters: ["Pierrot"],
    });
    const { storage, records } = storageWith({ ...cached, voices: [voice] });

    const next = await updateFanficState(storage, "chat-1", (latest) => ({
      ...latest,
      request: { ...latest.request, autoPolish: false },
    }));

    const stored = (records["chat-1"]!.metadata as { fanfic: FanficState }).fanfic;
    expect(stored.voices).toEqual([voice]);
    expect(stored.request.autoPolish).toBe(false);
    expect(next).toEqual(stored);
  });

  it("writes nothing when the fic's request is gone", async () => {
    const { storage, records } = storageWith(null);
    await expect(updateFanficState(storage, "chat-1", (latest) => latest)).rejects.toThrow(/request is gone/);
    expect(records["chat-1"]!.metadata).toEqual({});
  });
});
