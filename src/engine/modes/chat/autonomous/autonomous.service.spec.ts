import { describe, expect, it, vi } from "vitest";

import type { StorageEntity, StorageGateway, StorageListOptions } from "../../../capabilities/storage";
import { getMonday, type ConversationRoutine, type WeekSchedule } from "../schedules/schedule.service";
import {
  checkConversationAutonomous,
  checkConversationCharacterExchange,
  clearGenerationInProgress,
  getConversationStatus,
  markGenerationInProgress,
} from "./autonomous.service";

type JsonRecord = Record<string, unknown>;
type StorageCallLog = {
  gets: Array<{ entity: StorageEntity; id: string }>;
  lists: Array<{ entity: StorageEntity; options?: StorageListOptions }>;
  updates: Array<{ entity: StorageEntity; id: string; patch: Record<string, unknown> }>;
};
type TestStorageGateway = StorageGateway & { calls: StorageCallLog };

function deepMerge(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const base = target && typeof target === "object" && !Array.isArray(target) ? (target as JsonRecord) : {};
  const merged: JsonRecord = { ...base };
  for (const [key, value] of Object.entries(patch as JsonRecord)) merged[key] = deepMerge(base[key], value);
  return merged;
}

function storageGateway(records: { chats: JsonRecord[]; characters: JsonRecord[] }): TestStorageGateway {
  const rows: Partial<Record<StorageEntity, JsonRecord[]>> = {
    chats: records.chats,
    characters: records.characters,
  };
  const calls: StorageCallLog = { gets: [], lists: [], updates: [] };

  return {
    calls,
    async list<T = unknown>(entity: StorageEntity, options?: StorageListOptions): Promise<T[]> {
      calls.lists.push({ entity, options });
      if (options?.whereIn) {
        const { field, values } = options.whereIn;
        const selected = new Set(values);
        return (rows[entity] ?? []).filter((record) => selected.has(String(record[field]))) as T[];
      }
      return (rows[entity] ?? []) as T[];
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      calls.gets.push({ entity, id });
      return ((rows[entity] ?? []).find((record) => record.id === id) ?? null) as T | null;
    },
    async create<T = unknown>(_entity: StorageEntity, value: Record<string, unknown>): Promise<T> {
      return value as T;
    },
    async update<T = unknown>(entity: StorageEntity, id: string, patch: Record<string, unknown>): Promise<T> {
      calls.updates.push({ entity, id, patch });
      const record = (rows[entity] ?? []).find((item) => item.id === id);
      // Storage deep-merges character `data` patches.
      if (record) Object.assign(record, entity === "characters" ? deepMerge(record, patch) : patch);
      return { id, ...record, ...patch } as T;
    },
    async delete() {
      return { deleted: false };
    },
    async listChatMessages<T = unknown>() {
      return [] as T[];
    },
    async getChatMessage() {
      return null;
    },
    async createChatMessage<T = unknown>(_chatId: string, value: Record<string, unknown>) {
      return value as T;
    },
    async updateChatMessage<T = unknown>(_messageId: string, patch: Record<string, unknown>) {
      return patch as T;
    },
    async deleteChatMessage() {
      return { deleted: false };
    },
    async patchChatMessageExtra<T = unknown>() {
      return {} as T;
    },
    async addChatMessageSwipe<T = unknown>() {
      return {} as T;
    },
    async patchChatMetadata<T = unknown>(_chatId: string, patch: Record<string, unknown>) {
      return patch as T;
    },
    async patchChatSummaries<T = unknown>(_chatId: string, patch: Record<string, unknown>) {
      return patch as T;
    },
    async listChatMemories() {
      return [];
    },
    async getWorldState<T = unknown>() {
      return {} as T;
    },
    async saveTrackerSnapshot<T = unknown>(_chatId: string, snapshot: Record<string, unknown>) {
      return snapshot as T;
    },
    async listLorebookEntries<T = unknown>() {
      return [] as T[];
    },
    async createLorebookEntries<T = unknown>() {
      return [] as T[];
    },
    async promptFull() {
      return null;
    },
  };
}

function allDaySchedule(activity: string, status: "online" | "idle" | "dnd" | "offline"): WeekSchedule {
  const block = { time: "00:00-23:59", activity, status };
  return {
    weekStart: getMonday().toISOString(),
    inactivityThresholdMinutes: 60,
    talkativeness: 50,
    days: {
      Monday: [block],
      Tuesday: [block],
      Wednesday: [block],
      Thursday: [block],
      Friday: [block],
      Saturday: [block],
      Sunday: [block],
    },
  };
}

function alwaysBusyRoutine(): ConversationRoutine {
  return {
    weekStart: getMonday().toISOString(),
    generatedAt: new Date().toISOString(),
    sleep: "Keeps flexible hours.",
    busy: [{ when: "mornings afternoons evenings late night", summary: "classes", availability: "busy" }],
    freeish: ["quiet evenings"],
    replyStyle: "Slow when in class.",
    checkInStyle: "Likes texting at night.",
    socialEnergy: { level: "medium", reason: "Warm but focused." },
    inactivityThresholdMinutes: 45,
    talkativeness: 70,
  };
}
describe("getConversationStatus", () => {
  it("uses fuzzy routines before legacy schedules when reporting conversation status", async () => {
    const routine = alwaysBusyRoutine();
    const legacySchedule = allDaySchedule("legacy free time", "online");
    const storage = storageGateway({
      chats: [
        {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterRoutines: { "char-1": routine },
            characterSchedules: { "char-1": legacySchedule },
          },
        },
      ],
      characters: [{ id: "char-1", data: { extensions: {} } }],
    });

    const result = await getConversationStatus(storage, "chat-1");

    expect(result.statuses["char-1"]).toMatchObject({
      status: "dnd",
      activity: "classes",
      routine,
      availabilityExplanation: {
        label: "Busy",
        detail: "classes",
        message: "Busy: classes.",
      },
    });
    await expect(storage.get<JsonRecord>("characters", "char-1")).resolves.toMatchObject({
      data: {
        extensions: {
          conversationStatus: "dnd",
          conversationActivity: "classes",
          conversationStatusSource: "routine",
        },
      },
    });
  });

  it("returns a plain-language availability explanation with each status row", async () => {
    const schedule = allDaySchedule("in class", "dnd");
    const storage = storageGateway({
      chats: [
        {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "char-1": schedule },
          },
        },
      ],
      characters: [{ id: "char-1", data: { extensions: {} } }],
    });

    const result = await getConversationStatus(storage, "chat-1");

    expect(result.statuses["char-1"]).toMatchObject({
      status: "dnd",
      activity: "in class",
      availabilityExplanation: {
        label: "Busy",
        detail: "in class",
        message: "Busy: in class.",
      },
    });
  });
  it("keeps fallback availability response-only when a character has no schedule", async () => {
    const storage = storageGateway({
      chats: [
        {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: {},
          },
        },
      ],
      characters: [
        {
          id: "char-1",
          data: {
            extensions: {
              conversationStatus: "offline",
              conversationActivity: "asleep",
              conversationStatusSource: "schedule",
              conversationAvailabilityExplanation: "Unavailable: asleep.",
            },
          },
        },
      ],
    });

    const result = await getConversationStatus(storage, "chat-1");

    expect(result.statuses["char-1"]).toMatchObject({
      status: "online",
      activity: "unknown (no schedule)",
      availabilityExplanation: {
        label: "Available",
        detail: "unknown (no schedule)",
        message: "Available: unknown (no schedule).",
      },
    });
    const character = await storage.get<JsonRecord>("characters", "char-1");
    const extensions = ((character?.data as JsonRecord | undefined)?.extensions ?? {}) as JsonRecord;
    // Cleared keys are stored as null, which readers treat as unset.
    expect(extensions.conversationStatus ?? undefined).toBeUndefined();
    expect(extensions.conversationActivity ?? undefined).toBeUndefined();
    expect(extensions.conversationStatusSource ?? undefined).toBeUndefined();
    expect(extensions.conversationAvailabilityExplanation ?? undefined).toBeUndefined();

    const schedule = allDaySchedule("commuting", "idle");
    await storage.update("chats", "chat-1", {
      metadata: {
        conversationSchedulesEnabled: true,
        characterSchedules: { "char-1": schedule },
      },
    });
    await getConversationStatus(storage, "chat-1");

    await expect(storage.get<JsonRecord>("characters", "char-1")).resolves.toMatchObject({
      data: {
        extensions: {
          conversationStatus: "idle",
          conversationActivity: "commuting",
          conversationStatusSource: "schedule",
          conversationAvailabilityExplanation: "Delayed: commuting.",
        },
      },
    });
  });
  it("syncs the plain-language availability explanation into character extensions", async () => {
    const schedule = allDaySchedule("commuting", "idle");
    const storage = storageGateway({
      chats: [
        {
          id: "chat-1",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "char-1": schedule },
          },
        },
      ],
      characters: [{ id: "char-1", data: { extensions: {} } }],
    });

    await getConversationStatus(storage, "chat-1");

    await expect(storage.get<JsonRecord>("characters", "char-1")).resolves.toMatchObject({
      data: {
        extensions: {
          conversationStatus: "idle",
          conversationActivity: "commuting",
          conversationStatusSource: "schedule",
          conversationAvailabilityExplanation: "Delayed: commuting.",
        },
      },
    });
  });
  it("batch-loads character rows before syncing status for single-character and group chats", async () => {
    const singleSchedule = allDaySchedule("reading", "online");
    const groupSchedule = allDaySchedule("commuting", "idle");
    const groupRoutine = alwaysBusyRoutine();
    const storage = storageGateway({
      chats: [
        {
          id: "single-chat",
          mode: "conversation",
          characterIds: ["single-char"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "single-char": singleSchedule },
          },
        },
        {
          id: "group-chat",
          mode: "conversation",
          characterIds: ["group-char-1", "group-char-2", "group-char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "group-char-1": groupSchedule },
            characterRoutines: { "group-char-2": groupRoutine },
          },
        },
      ],
      characters: [
        { id: "single-char", data: { extensions: {} } },
        { id: "group-char-1", data: { extensions: {} } },
        { id: "group-char-2", data: { extensions: {} } },
      ],
    });

    const singleResult = await getConversationStatus(storage, "single-chat");
    const groupResult = await getConversationStatus(storage, "group-chat");

    expect(singleResult.persistedCharacterIds).toEqual(["single-char"]);
    expect(groupResult.persistedCharacterIds).toEqual(["group-char-1", "group-char-2"]);

    expect(storage.calls.lists.filter((call) => call.entity === "characters")).toEqual([
      {
        entity: "characters",
        options: { whereIn: { field: "id", values: ["single-char"] } },
      },
      {
        entity: "characters",
        options: { whereIn: { field: "id", values: ["group-char-1", "group-char-2"] } },
      },
    ]);
    expect(storage.calls.gets.filter((call) => call.entity === "characters")).toEqual([]);
    expect(storage.calls.updates.filter((call) => call.entity === "characters").map((call) => call.id)).toEqual([
      "single-char",
      "group-char-1",
      "group-char-2",
    ]);
  });

  it("coalesces concurrent status refreshes for the same chat", async () => {
    const schedule = allDaySchedule("reading logs", "online");
    const routine = alwaysBusyRoutine();
    const storage = storageGateway({
      chats: [
        {
          id: "group-chat",
          mode: "conversation",
          characterIds: ["char-a", "char-b", "char-a"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "char-a": schedule },
            characterRoutines: { "char-b": routine },
          },
        },
      ],
      characters: [
        { id: "char-a", data: { extensions: {} } },
        { id: "char-b", data: { extensions: {} } },
      ],
    });

    const [first, second] = await Promise.all([
      getConversationStatus(storage, "group-chat"),
      getConversationStatus(storage, "group-chat"),
    ]);

    expect(second).toBe(first);
    expect(storage.calls.lists.filter((call) => call.entity === "characters")).toEqual([
      {
        entity: "characters",
        options: { whereIn: { field: "id", values: ["char-a", "char-b"] } },
      },
    ]);
    expect(storage.calls.updates.filter((call) => call.entity === "characters").map((call) => call.id)).toEqual([
      "char-a",
      "char-b",
    ]);
  });
});

describe("autonomous fallback and character exchange guards", () => {
  it("does not trigger the unanswered-user fallback during active generation or immediately after a user message", async () => {
    vi.useFakeTimers();
    try {
      const startMs = Date.parse("2026-06-23T12:00:00.000Z");
      vi.setSystemTime(startMs);
      const schedule = allDaySchedule("free time", "online");
      const messages = [{ role: "user", createdAt: new Date(startMs).toISOString(), characterId: null, extra: {} }];
      const base = storageGateway({
        chats: [
          {
            id: "auto-chat-1",
            mode: "conversation",
            characterIds: ["char-1"],
            metadata: {
              autonomousMessages: true,
              conversationSchedulesEnabled: true,
              characterSchedules: { "char-1": schedule },
            },
          },
        ],
        characters: [{ id: "char-1", data: { extensions: {} } }],
      });
      const storage: StorageGateway = {
        ...base,
        async listChatMessages<T = unknown>() {
          return messages as T[];
        },
      };

      // Fresh user message (5s ago) must not trigger at 0ms inactivity.
      vi.setSystemTime(startMs + 5_000);
      const immediate = await checkConversationAutonomous(storage, { chatId: "auto-chat-1" });
      expect(immediate.shouldTrigger).toBe(false);

      // An older unanswered message (3 min ago) must still be blocked while generation is in progress.
      vi.setSystemTime(startMs + 3 * 60 * 1000);
      const token = markGenerationInProgress("auto-chat-1");
      try {
        const duringGen = await checkConversationAutonomous(storage, { chatId: "auto-chat-1" });
        expect(duringGen.shouldTrigger).toBe(false);
      } finally {
        clearGenerationInProgress("auto-chat-1", token);
      }

      // Once generation finishes and minimum inactivity has elapsed, fallback triggers with real inactivityMs.
      const afterGen = await checkConversationAutonomous(storage, { chatId: "auto-chat-1" });
      expect(afterGen.shouldTrigger).toBe(true);
      expect(afterGen.characterIds).toEqual(["char-1"]);
      expect(afterGen.inactivityMs).toBeGreaterThanOrEqual(2 * 60 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("enforces scene locks, excludes scene-busy characters, and supports scheduleless characters in exchanges", async () => {
    const now = Date.now();
    const messages = [
      { role: "user", createdAt: new Date(now - 60_000).toISOString(), characterId: null, extra: {} },
      { role: "assistant", createdAt: new Date(now - 10_000).toISOString(), characterId: "char-a", extra: {} },
    ];
    const makeStorage = (metadata: JsonRecord): StorageGateway => ({
      ...storageGateway({
        chats: [
          {
            id: "exchange-chat-1",
            mode: "conversation",
            characterIds: ["char-a", "char-b", "char-c"],
            metadata,
          },
        ],
        characters: [
          { id: "char-a", data: { extensions: {} } },
          { id: "char-b", data: { extensions: {} } },
          { id: "char-c", data: { extensions: {} } },
        ],
      }),
      async listChatMessages<T = unknown>() {
        return messages as T[];
      },
    });

    const activeScene = await checkConversationCharacterExchange(
      makeStorage({ characterExchanges: true, sceneStatus: "active" }),
      { chatId: "exchange-chat-1", lastSpeakerCharId: "char-a" },
    );
    expect(activeScene).toMatchObject({ shouldTrigger: false, reason: "scene_active" });

    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      const scheduleless = await checkConversationCharacterExchange(
        makeStorage({ characterExchanges: true, sceneBusyCharIds: ["char-b"] }),
        { chatId: "exchange-chat-1", lastSpeakerCharId: "char-a" },
      );
      expect(scheduleless.shouldTrigger).toBe(true);
      expect(scheduleless.characterIds).toEqual(["char-c"]);
    } finally {
      randomSpy.mockRestore();
    }
  });
});
