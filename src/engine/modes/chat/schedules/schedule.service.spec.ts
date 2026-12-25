import { describe, expect, it, vi } from "vitest";

import type { LlmGateway, LlmRequest } from "../../../capabilities/llm";
import type { StorageEntity, StorageGateway } from "../../../capabilities/storage";

import {
  getAvailabilityAutonomousPolicy,
  getAvailabilityDecision,
  getCurrentStatus,
  generateConversationSchedules,
  getAvailabilityExplanation,
  getAvailabilityResponseDelay,
  getEnabledConversationRoutines,
  type ConversationRoutine,
  type WeekSchedule,
} from "./schedule.service";

const baseSchedule: WeekSchedule = {
  weekStart: "2026-06-22T00:00:00.000Z",
  inactivityThresholdMinutes: 60,
  talkativeness: 50,
  days: {
    Monday: [],
    Tuesday: [
      { time: "09:00-10:00", activity: "free time", status: "online" },
      { time: "10:00-11:00", activity: "commuting", status: "idle" },
      { time: "11:00-12:00", activity: "in class", status: "dnd" },
      { time: "12:00-13:00", activity: "sleeping", status: "offline" },
    ],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
    Sunday: [],
  },
};

const baseRoutine: ConversationRoutine = {
  weekStart: "2026-06-22T00:00:00.000Z",
  generatedAt: "2026-06-22T12:00:00.000Z",
  sleep: "Usually sleeps late night to mid-morning.",
  busy: [{ when: "Weekday afternoons", summary: "classes", availability: "busy" }],
  freeish: ["Evenings after dinner are usually relaxed."],
  replyStyle: "Fast when relaxed, slow when busy.",
  checkInStyle: "Likes texting at night.",
  socialEnergy: { level: "medium", reason: "Warm but focused." },
  inactivityThresholdMinutes: 45,
  talkativeness: 72,
};

function tuesdayAt(hour: number, minute = 0): Date {
  return new Date(2026, 5, 23, hour, minute, 0, 0);
}

describe("getAvailabilityDecision", () => {
  it("treats online schedule blocks as immediately available", () => {
    expect(getAvailabilityDecision(baseSchedule, tuesdayAt(9, 30))).toMatchObject({
      source: "schedule",
      status: "online",
      activity: "free time",
      availability: "available",
      canReplyNow: true,
      canMessageFirst: true,
      delayKind: "none",
      reason: "free time",
    });
  });

  it("treats idle schedule blocks as delayed and dnd blocks as busy", () => {
    expect(getAvailabilityDecision(baseSchedule, tuesdayAt(10, 30))).toMatchObject({
      status: "idle",
      availability: "delayed",
      canReplyNow: false,
      canMessageFirst: true,
      delayKind: "short",
      reason: "commuting",
    });
    expect(getAvailabilityDecision(baseSchedule, tuesdayAt(11, 30))).toMatchObject({
      status: "dnd",
      availability: "busy",
      canReplyNow: false,
      canMessageFirst: true,
      delayKind: "long",
      reason: "in class",
    });
  });

  it("treats offline schedule blocks as unavailable", () => {
    expect(getAvailabilityDecision(baseSchedule, tuesdayAt(12, 30))).toMatchObject({
      status: "offline",
      activity: "sleeping",
      availability: "unavailable",
      canReplyNow: false,
      canMessageFirst: false,
      delayKind: "blocked",
      reason: "sleeping",
    });
  });

  it("carries sparse overnight blocks from the previous day into the next morning", () => {
    const schedule: WeekSchedule = {
      ...baseSchedule,
      days: {
        Monday: [{ time: "23:00-07:00", activity: "sleeping", status: "offline" }],
        Tuesday: [],
        Wednesday: [],
        Thursday: [],
        Friday: [],
        Saturday: [],
        Sunday: [],
      },
    };

    expect(getCurrentStatus(schedule, tuesdayAt(1, 15))).toEqual({ status: "offline", activity: "sleeping" });
    expect(getAvailabilityDecision(schedule, tuesdayAt(1, 15))).toMatchObject({
      status: "offline",
      activity: "sleeping",
      availability: "unavailable",
      canReplyNow: false,
      canMessageFirst: false,
    });
  });

  it("does not treat future same-day overnight blocks as current availability", () => {
    const schedule: WeekSchedule = {
      ...baseSchedule,
      days: {
        Monday: [],
        Tuesday: [{ time: "23:00-07:00", activity: "sleeping later", status: "offline" }],
        Wednesday: [],
        Thursday: [],
        Friday: [],
        Saturday: [],
        Sunday: [],
      },
    };

    expect(getCurrentStatus(schedule, tuesdayAt(1, 15))).toEqual({ status: "online", activity: "free time" });
  });

  it("prefers previous-day overnight carry over a future same-day overnight block", () => {
    const schedule: WeekSchedule = {
      ...baseSchedule,
      days: {
        Monday: [{ time: "23:00-07:00", activity: "sleeping", status: "offline" }],
        Tuesday: [{ time: "23:00-07:00", activity: "sleeping later", status: "offline" }],
        Wednesday: [],
        Thursday: [],
        Friday: [],
        Saturday: [],
        Sunday: [],
      },
    };

    expect(getCurrentStatus(schedule, tuesdayAt(1, 15))).toEqual({ status: "offline", activity: "sleeping" });
  });

  it("resolves weekday afternoon class routines as busy without exact blocks", () => {
    expect(getAvailabilityDecision(baseRoutine, tuesdayAt(14, 15))).toMatchObject({
      source: "routine",
      status: "dnd",
      availability: "busy",
      activity: "classes",
      canReplyNow: false,
      canMessageFirst: true,
      delayKind: "long",
    });
  });

  it("resolves evening texting routines as available and likely to message first", () => {
    expect(getAvailabilityDecision(baseRoutine, tuesdayAt(20, 30))).toMatchObject({
      source: "routine",
      status: "online",
      availability: "available",
      activity: "Evenings after dinner are usually relaxed.",
      canReplyNow: true,
      canMessageFirst: true,
      delayKind: "none",
    });
  });

  it("resolves sleep tendency as unavailable without exact sleep blocks", () => {
    expect(getAvailabilityDecision(baseRoutine, tuesdayAt(2, 15))).toMatchObject({
      source: "routine",
      status: "offline",
      availability: "unavailable",
      activity: "Usually sleeps late night to mid-morning.",
      canReplyNow: false,
      canMessageFirst: false,
      delayKind: "blocked",
    });
  });

  it("falls back to available when no schedule exists", () => {
    expect(getAvailabilityDecision(null, tuesdayAt(12, 30), "no routine")).toEqual({
      source: "fallback",
      status: "online",
      activity: "no routine",
      availability: "available",
      canReplyNow: true,
      canMessageFirst: true,
      delayKind: "none",
      reason: "no routine",
    });
  });

  it("uses availability decisions to preserve configured busy delays", () => {
    const schedule: WeekSchedule = {
      ...baseSchedule,
      idleResponseDelayMinutes: 7,
      dndResponseDelayMinutes: 42,
    };

    expect(getAvailabilityResponseDelay(getAvailabilityDecision(schedule, tuesdayAt(9, 30)), schedule)).toBe(0);
    expect(getAvailabilityResponseDelay(getAvailabilityDecision(schedule, tuesdayAt(10, 30)), schedule)).toBe(
      7 * 60 * 1000,
    );
    expect(getAvailabilityResponseDelay(getAvailabilityDecision(schedule, tuesdayAt(11, 30)), schedule)).toBe(
      42 * 60 * 1000,
    );
    expect(getAvailabilityResponseDelay(getAvailabilityDecision(schedule, tuesdayAt(12, 30)), schedule)).toBe(0);
  });

  it("uses mention delays for urgent availability decisions", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      expect(
        getAvailabilityResponseDelay(getAvailabilityDecision(baseSchedule, tuesdayAt(9, 30)), baseSchedule, true),
      ).toBe(0);
      expect(
        getAvailabilityResponseDelay(getAvailabilityDecision(baseSchedule, tuesdayAt(10, 30)), baseSchedule, true),
      ).toBe(5 * 1000);
      expect(
        getAvailabilityResponseDelay(getAvailabilityDecision(baseSchedule, tuesdayAt(11, 30)), baseSchedule, true),
      ).toBe(30 * 1000);
      expect(
        getAvailabilityResponseDelay(getAvailabilityDecision(baseSchedule, tuesdayAt(12, 30)), baseSchedule, true),
      ).toBe(0);
    } finally {
      random.mockRestore();
    }
  });

  it("maps availability decisions to autonomous message eligibility", () => {
    expect(getAvailabilityAutonomousPolicy(getAvailabilityDecision(baseSchedule, tuesdayAt(9, 30)))).toEqual({
      canMessageFirst: true,
      canJoinCharacterExchange: true,
      inactivityThresholdMultiplier: 1,
    });
    expect(getAvailabilityAutonomousPolicy(getAvailabilityDecision(baseSchedule, tuesdayAt(10, 30)))).toEqual({
      canMessageFirst: true,
      canJoinCharacterExchange: true,
      inactivityThresholdMultiplier: 1,
    });
    expect(getAvailabilityAutonomousPolicy(getAvailabilityDecision(baseSchedule, tuesdayAt(11, 30)))).toEqual({
      canMessageFirst: true,
      canJoinCharacterExchange: false,
      inactivityThresholdMultiplier: 3,
    });
    expect(getAvailabilityAutonomousPolicy(getAvailabilityDecision(baseSchedule, tuesdayAt(12, 30)))).toEqual({
      canMessageFirst: false,
      canJoinCharacterExchange: false,
      inactivityThresholdMultiplier: Infinity,
    });
  });
  it("explains availability decisions in plain language", () => {
    expect(getAvailabilityExplanation(getAvailabilityDecision(baseSchedule, tuesdayAt(9, 30)))).toEqual({
      label: "Available",
      detail: "free time",
      message: "Available: free time.",
    });
    expect(getAvailabilityExplanation(getAvailabilityDecision(baseSchedule, tuesdayAt(10, 30)))).toEqual({
      label: "Delayed",
      detail: "commuting",
      message: "Delayed: commuting.",
    });
    expect(getAvailabilityExplanation(getAvailabilityDecision(baseSchedule, tuesdayAt(11, 30)))).toEqual({
      label: "Busy",
      detail: "in class",
      message: "Busy: in class.",
    });
    expect(getAvailabilityExplanation(getAvailabilityDecision(baseSchedule, tuesdayAt(12, 30)))).toEqual({
      label: "Unavailable",
      detail: "sleeping",
      message: "Unavailable: sleeping.",
    });
    expect(getAvailabilityExplanation(getAvailabilityDecision(null, tuesdayAt(12, 30), ""))).toEqual({
      label: "Available",
      detail: "free time",
      message: "Available: free time.",
    });
  });
});

type JsonRecord = Record<string, unknown>;

function parseJsonRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function generatedAvailabilityScheduleJson(): string {
  const blocks = [
    { time: "00:00-06:00", activity: "dreaming", availability: "unavailable" },
    { time: "06:00-09:00", activity: "breakfast", availability: "delayed" },
    { time: "09:00-17:00", activity: "focused research", availability: "busy" },
    { time: "17:00-23:59", activity: "open chat", availability: "available" },
  ];
  return JSON.stringify({
    talkativeness: 65,
    inactivityThresholdMinutes: 45,
    days: {
      Monday: blocks,
      Tuesday: blocks,
      Wednesday: blocks,
      Thursday: blocks,
      Friday: blocks,
      Saturday: blocks,
      Sunday: blocks,
    },
  });
}

function generatedConversationRoutineJson(): string {
  return JSON.stringify({
    talkativeness: 72,
    inactivityThresholdMinutes: 45,
    sleep: "Usually sleeps late night to mid-morning.",
    busy: [{ when: "Weekday afternoons", summary: "classes", availability: "busy" }],
    freeish: ["Evenings after dinner are usually relaxed."],
    replyStyle: "Fast when relaxed, slow when busy.",
    checkInStyle: "Likes texting at night.",
    socialEnergy: { level: "medium", reason: "Warm but focused." },
  });
}

function allEmptySparseWeekJson(): string {
  return `{
    "talkativeness": 65,
    "inactivityThresholdMinutes": 45,
    "days": {
      "Monday": [],
      "Tuesday": [],
      "Wednesday": [],
      "Thursday": [],
      "Friday": [],
      "Saturday": [],
      "Sunday": []
    }
  }`;
}

function llmWithRawResponse(content: string): LlmGateway & { requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  return {
    requests,
    async complete(request: LlmRequest): Promise<string> {
      requests.push(request);
      return content;
    },
    async *stream() {},
    async listModels() {
      return [];
    },
  };
}

function scheduleStorageGateway(extra: Partial<Record<StorageEntity, JsonRecord[]>> = {}): StorageGateway {
  const rows: Partial<Record<StorageEntity, JsonRecord[]>> = {
    chats: [
      {
        id: "chat-1",
        mode: "conversation",
        connectionId: "conn-1",
        characterIds: ["char-1"],
        metadata: {},
      },
    ],
    characters: [
      {
        id: "char-1",
        data: {
          name: "Mira",
          description: "A focused researcher.",
          personality: "Warm but serious.",
          extensions: {},
        },
      },
    ],
    connections: [{ id: "conn-1", model: "test-model" }],
    lorebooks: [],
    "lorebook-entries": [],
    ...extra,
  };

  return {
    async list<T = unknown>(entity: StorageEntity): Promise<T[]> {
      return (rows[entity] ?? []) as T[];
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      return ((rows[entity] ?? []).find((record) => record.id === id) ?? null) as T | null;
    },
    async create<T = unknown>(_entity: StorageEntity, value: Record<string, unknown>): Promise<T> {
      return value as T;
    },
    async update<T = unknown>(entity: StorageEntity, id: string, patch: Record<string, unknown>): Promise<T> {
      const record = (rows[entity] ?? []).find((item) => item.id === id);
      if (record) Object.assign(record, patch);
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
    async patchChatMetadata<T = unknown>(chatId: string, patch: Record<string, unknown>) {
      const chat = rows.chats?.find((record) => record.id === chatId);
      if (chat) chat.metadata = patch;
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

describe("generateConversationSchedules availability output", () => {
  it("generates fuzzy routines and stores them beside legacy schedules", async () => {
    const storage = scheduleStorageGateway();
    const llm = llmWithRawResponse(generatedConversationRoutineJson());

    const result = await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });
    const chat = await storage.get<JsonRecord>("chats", "chat-1");

    expect(result.routines["char-1"]).toMatchObject({
      sleep: "Usually sleeps late night to mid-morning.",
      busy: [{ when: "Weekday afternoons", summary: "classes", availability: "busy" }],
      freeish: ["Evenings after dinner are usually relaxed."],
      replyStyle: "Fast when relaxed, slow when busy.",
      checkInStyle: "Likes texting at night.",
      socialEnergy: { level: "medium", reason: "Warm but focused." },
      inactivityThresholdMinutes: 45,
      talkativeness: 72,
    });
    expect(parseJsonRecord(chat?.metadata).characterRoutines).toMatchObject(result.routines);
    expect(parseJsonRecord(chat?.metadata).characterSchedules).toBeUndefined();
  });

  it("asks the LLM for fuzzy routines instead of schedule blocks", async () => {
    const storage = scheduleStorageGateway();
    const llm = llmWithRawResponse(generatedConversationRoutineJson());

    await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    const systemPrompt = llm.requests[0]?.messages[0]?.content ?? "";
    expect(systemPrompt).toContain("fuzzy conversation routine");
    expect(systemPrompt).toContain("Do not create a calendar");
    expect(systemPrompt).not.toContain("time blocks");
    expect(systemPrompt).not.toContain("Include ALL 7 day keys");
  });

  it("ignores malformed routine metadata safely", () => {
    expect(
      getEnabledConversationRoutines({
        conversationSchedulesEnabled: true,
        characterRoutines: {
          "char-1": {
            sleep: "",
            busy: [],
            freeish: [],
            replyStyle: "",
            checkInStyle: "",
            socialEnergy: { level: "medium", reason: "" },
          },
        },
      }),
    ).toEqual({});
  });

  it("accepts availability labels from the LLM while saving legacy schedule statuses", async () => {
    const storage = scheduleStorageGateway();
    const llm = llmWithRawResponse(generatedAvailabilityScheduleJson());

    const result = await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    expect(result.schedules["char-1"]?.days.Monday).toEqual([
      { time: "00:00-06:00", activity: "dreaming", status: "offline" },
      { time: "06:00-09:00", activity: "breakfast", status: "idle" },
      { time: "09:00-17:00", activity: "focused research", status: "dnd" },
      { time: "17:00-23:59", activity: "open chat", status: "online" },
    ]);
  });

  it("no longer asks the LLM for sparse schedule block exceptions", async () => {
    const storage = scheduleStorageGateway();
    const llm = llmWithRawResponse(generatedAvailabilityScheduleJson());

    await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    const systemPrompt = llm.requests[0]?.messages[0]?.content ?? "";
    expect(systemPrompt).toContain("fuzzy conversation routine");
    expect(systemPrompt).not.toContain("availability exceptions");
    expect(systemPrompt).not.toContain("Do not fill every hour of the day");
    expect(systemPrompt).not.toContain("covering the full 24 hours");
  });

  it("accepts an all-empty sparse week raw LLM response as available by default", async () => {
    const storage = scheduleStorageGateway();
    const emptyDays = {
      Monday: [],
      Tuesday: [],
      Wednesday: [],
      Thursday: [],
      Friday: [],
      Saturday: [],
      Sunday: [],
    };
    const llm = llmWithRawResponse(allEmptySparseWeekJson());

    const result = await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    expect(result.schedules["char-1"]?.days).toEqual(emptyDays);
    expect(getCurrentStatus(result.schedules["char-1"]!, tuesdayAt(1, 15))).toEqual({
      status: "online",
      activity: "free time",
    });
  });

  it("accepts sparse weeks with only a few exception blocks", async () => {
    const storage = scheduleStorageGateway();
    const llm = llmWithRawResponse(
      JSON.stringify({
        talkativeness: 65,
        inactivityThresholdMinutes: 45,
        days: {
          Monday: [{ time: "09:00-11:00", activity: "studio work", availability: "busy", status: "dnd" }],
          Tuesday: [],
          Wednesday: [],
          Thursday: [],
          Friday: [],
          Saturday: [],
          Sunday: [],
        },
      }),
    );

    const result = await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    expect(result.schedules["char-1"]?.days.Monday).toEqual([
      { time: "09:00-11:00", activity: "studio work", status: "dnd" },
    ]);
    expect(result.schedules["char-1"]?.days.Tuesday).toEqual([]);
  });
  it("rejects conflicting availability and legacy status rows", async () => {
    const storage = scheduleStorageGateway();
    const blocks = [{ time: "09:00-17:00", activity: "focused research", availability: "busy", status: "online" }];
    const llm = llmWithRawResponse(
      JSON.stringify({
        talkativeness: 65,
        inactivityThresholdMinutes: 45,
        days: {
          Monday: blocks,
          Tuesday: blocks,
          Wednesday: blocks,
          Thursday: blocks,
          Friday: blocks,
          Saturday: blocks,
          Sunday: blocks,
        },
      }),
    );

    await expect(
      generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true }),
    ).rejects.toThrow("Schedule block availability/status mismatch");
  });

  it("rejects invalid availability labels instead of falling back to legacy status", async () => {
    const storage = scheduleStorageGateway();
    const blocks = [{ time: "09:00-17:00", activity: "focused research", availability: "maybe", status: "online" }];
    const llm = llmWithRawResponse(
      JSON.stringify({
        talkativeness: 65,
        inactivityThresholdMinutes: 45,
        days: {
          Monday: blocks,
          Tuesday: blocks,
          Wednesday: blocks,
          Thursday: blocks,
          Friday: blocks,
          Saturday: blocks,
          Sunday: blocks,
        },
      }),
    );

    await expect(
      generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true }),
    ).rejects.toThrow("Schedule block has unsupported availability");
  });
  it("rejects invalid availability labels even when activity could infer a status", async () => {
    const storage = scheduleStorageGateway();
    const blocks = [{ time: "09:00-17:00", activity: "sleeping", availability: "maybe" }];
    const llm = llmWithRawResponse(
      JSON.stringify({
        talkativeness: 65,
        inactivityThresholdMinutes: 45,
        days: {
          Monday: blocks,
          Tuesday: blocks,
          Wednesday: blocks,
          Thursday: blocks,
          Friday: blocks,
          Saturday: blocks,
          Sunday: blocks,
        },
      }),
    );

    await expect(
      generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true }),
    ).rejects.toThrow("Schedule block has unsupported availability");
  });
  it("supports mixed availability and status-only schedule rows", async () => {
    const storage = scheduleStorageGateway();
    const blocks = [
      { time: "09:00-12:00", activity: "breakfast", availability: "delayed" },
      { time: "12:00-17:00", activity: "focused research", status: "offline" },
      { time: "17:00-23:00", activity: "sleeping" },
    ];
    const llm = llmWithRawResponse(
      JSON.stringify({
        talkativeness: 65,
        inactivityThresholdMinutes: 45,
        days: {
          Monday: blocks,
          Tuesday: blocks,
          Wednesday: blocks,
          Thursday: blocks,
          Friday: blocks,
          Saturday: blocks,
          Sunday: blocks,
        },
      }),
    );

    const result = await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    expect(result.schedules["char-1"]?.days.Monday).toEqual([
      { time: "09:00-12:00", activity: "breakfast", status: "idle" },
      { time: "12:00-17:00", activity: "focused research", status: "offline" },
      { time: "17:00-23:00", activity: "sleeping", status: "offline" },
    ]);
  });
});

describe("generateConversationSchedules helper route", () => {
  const connections: JsonRecord[] = [
    { id: "conn-1", name: "Chat", provider: "openai", model: "test-model" },
    { id: "cheap", name: "Cheap", provider: "openai", model: "cheap-model" },
    { id: "local", name: "Local", provider: "custom", model: "local-model", baseUrl: "http://localhost:1234/v1" },
  ];
  function routedStorage(routing: JsonRecord): StorageGateway {
    return scheduleStorageGateway({
      connections,
      "app-settings": [{ id: "model-routing", value: routing }],
    });
  }

  it("keeps the chat's connection when the task is not routed", async () => {
    const llm = llmWithRawResponse(generatedConversationRoutineJson());
    await generateConversationSchedules(
      { storage: routedStorage({ version: 1, routes: { status: "cheap" } }), llm },
      { chatId: "chat-1", forceRefresh: true },
    );
    expect(new Set(llm.requests.map((request) => request.connectionId))).toEqual(new Set(["conn-1"]));
  });

  it("writes schedules on the routed connection instead of the chat's", async () => {
    const llm = llmWithRawResponse(generatedConversationRoutineJson());
    await generateConversationSchedules(
      { storage: routedStorage({ version: 1, routes: { schedules: "cheap" } }), llm },
      { chatId: "chat-1", forceRefresh: true },
    );
    expect(llm.requests.length).toBeGreaterThan(0);
    expect(new Set(llm.requests.map((request) => request.connectionId))).toEqual(new Set(["cheap"]));
  });

  it("stops on a route to a deleted connection, and keeps a local-only task off remote connections", async () => {
    for (const routing of [
      { version: 1, routes: { schedules: "gone" } },
      { version: 1, routes: {}, localOnly: ["schedules"] },
      { version: 1, routes: { schedules: "cheap" }, localOnly: ["schedules"] },
    ]) {
      const llm = llmWithRawResponse(generatedConversationRoutineJson());
      await expect(
        generateConversationSchedules(
          { storage: routedStorage(routing), llm },
          { chatId: "chat-1", forceRefresh: true },
        ),
      ).rejects.toMatchObject({ name: "ModelRouteError", code: "route_unavailable" });
      expect(llm.requests).toEqual([]);
    }
    const llm = llmWithRawResponse(generatedConversationRoutineJson());
    await generateConversationSchedules(
      { storage: routedStorage({ version: 1, routes: { schedules: "local" }, localOnly: ["schedules"] }), llm },
      { chatId: "chat-1", forceRefresh: true },
    );
    expect(new Set(llm.requests.map((request) => request.connectionId))).toEqual(new Set(["local"]));
  });

  it("emits a null characterSchedules tombstone when migrating legacy schedules to fuzzy routines", async () => {
    const patches: Array<{ chatId: string; patch: Record<string, unknown> }> = [];
    const base = scheduleStorageGateway({
      chats: [
        {
          id: "chat-1",
          mode: "conversation",
          connectionId: "conn-1",
          characterIds: ["char-1"],
          metadata: {
            conversationSchedulesEnabled: true,
            characterSchedules: { "char-1": baseSchedule },
          },
        },
      ],
    });
    const storage: StorageGateway = {
      ...base,
      async patchChatMetadata<T = unknown>(chatId: string, patch: Record<string, unknown>) {
        patches.push({ chatId, patch });
        return patch as T;
      },
    };
    const llm = llmWithRawResponse(generatedConversationRoutineJson());

    await generateConversationSchedules({ storage, llm }, { chatId: "chat-1", forceRefresh: true });

    expect(patches).toHaveLength(1);
    expect(patches[0]!.patch.characterSchedules).toBeNull();
    expect(patches[0]!.patch.characterRoutines).toHaveProperty("char-1");
  });
});
