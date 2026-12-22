import { describe, expect, it, vi } from "vitest";

import type { StorageGateway } from "../capabilities/storage";
import type { AgentResult } from "../contracts/types/agent";
import {
  commitTrackerSnapshotForTarget,
  copyTrackerSnapshotsForRebasedMessages,
  createTrackerSnapshotReadContext,
  getTrackerSnapshotForTarget,
  persistTrackerSnapshotForTurn,
  resolveVisibleTrackerStateFallbackMessageIds,
  selectTrackerSnapshotForGeneration,
  trackerSnapshotTargetFromMessage,
} from "./tracker-snapshots";

function createTrackerStorage(): StorageGateway {
  const storage = {
    list: vi.fn(async (entity: string) => (entity === "personas" ? [{ id: "persona-1", name: "Xel" }] : [])),
    get: vi.fn(async (entity: string, id: string) => {
      if (entity === "chats") return { id, personaId: "persona-1", gameState: null };
      if (entity === "personas") return { id: "persona-1", name: "Xel" };
      return null;
    }),
    create: vi.fn(async (_entity: string, value: Record<string, unknown>) => value),
    update: vi.fn(async (_entity: string, id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
    delete: vi.fn(async () => ({ deleted: true })),
    listChatMessages: vi.fn(async () => []),
    getChatMessage: vi.fn(async () => null),
    createChatMessage: vi.fn(async (_chatId: string, value: Record<string, unknown>) => value),
    updateChatMessage: vi.fn(async (_messageId: string, patch: Record<string, unknown>) => patch),
    deleteChatMessage: vi.fn(async () => ({ deleted: true })),
    patchChatMessageExtra: vi.fn(async (_messageId: string, patch: Record<string, unknown>) => patch),
    addChatMessageSwipe: vi.fn(async () => ({})),
    patchChatMetadata: vi.fn(async (_chatId: string, patch: Record<string, unknown>) => patch),
    patchChatSummaries: vi.fn(async (_chatId: string, patch: Record<string, unknown>) => patch),
    listChatMemories: vi.fn(async () => []),
    getWorldState: vi.fn(async () => null),
    saveTrackerSnapshot: vi.fn(async (_chatId: string, snapshot: Record<string, unknown>) => snapshot),
    listLorebookEntries: vi.fn(async () => []),
    promptFull: vi.fn(async () => null),
    createLorebookEntries: vi.fn(async () => []),
  };
  return storage as unknown as StorageGateway;
}

describe("persistTrackerSnapshotForTurn", () => {
  it("filters player persona rows that only identify through characterIds before canonical parsing", async () => {
    const storage = createTrackerStorage();
    const result: AgentResult = {
      agentId: "character-tracker",
      agentType: "character-tracker",
      type: "character_tracker_update",
      success: true,
      error: null,
      data: {
        presentCharacters: [
          { name: "Masked Hero", characterIds: ["persona-1"], mood: "ready" },
          { name: "Mira", characterIds: ["character-1"], mood: "watchful" },
        ],
      },
      tokensUsed: 0,
      durationMs: 0,
    };

    const snapshot = await persistTrackerSnapshotForTurn(storage, "chat-1", { messageId: "msg-1", swipeIndex: 0 }, [
      result,
    ]);

    expect(snapshot?.presentCharacters.map((character) => character.name)).toEqual(["Mira"]);
    expect(snapshot?.presentCharacters[0]).toMatchObject({ characterId: "Mira", mood: "watchful" });
  });
});

describe("targeted tracker snapshot reads", () => {
  it("uses the exact-target capability without listing tracker history", async () => {
    const list = vi.fn(async () => {
      throw new Error("generic list should not be called");
    });
    const getTrackerSnapshot = vi.fn(async () => ({
      id: "snapshot-1",
      chatId: "chat-1",
      messageId: "message-1",
      swipeIndex: 2,
      location: "Harbor",
    }));
    const storage = { list, getTrackerSnapshot } as unknown as StorageGateway;

    const result = await getTrackerSnapshotForTarget(storage, "chat-1", { messageId: "message-1", swipeIndex: 2 });

    expect(result).toMatchObject({ messageId: "message-1", swipeIndex: 2, location: "Harbor" });
    expect(getTrackerSnapshot).toHaveBeenCalledWith("chat-1", { messageId: "message-1", swipeIndex: 2 });
    expect(list).not.toHaveBeenCalled();
  });

  it("uses the focused selector without transferring irrelevant history", async () => {
    const list = vi.fn(async () => {
      throw new Error("generic list should not be called");
    });
    const selectTrackerSnapshot = vi.fn(async () => ({
      id: "snapshot-visible",
      chatId: "chat-1",
      messageId: "visible-message",
      swipeIndex: 1,
      committed: false,
    }));
    const storage = { list, selectTrackerSnapshot } as unknown as StorageGateway;
    const options = {
      preferLatestVisible: true,
      visibleAnchor: { messageId: "visible-message", swipeIndex: 1 },
      excludeMessageId: "regenerated-message",
      fallbackTargets: [{ messageId: "visible-message", swipeIndex: 1 }],
    };

    const result = await selectTrackerSnapshotForGeneration(storage, "chat-1", options);

    expect(result).toMatchObject({ id: "snapshot-visible", messageId: "visible-message", swipeIndex: 1 });
    expect(selectTrackerSnapshot).toHaveBeenCalledWith("chat-1", options);
    expect(list).not.toHaveBeenCalled();
  });
});

describe("trackerSnapshotTargetFromMessage", () => {
  it("returns null for non-objects or blank ids", () => {
    expect(trackerSnapshotTargetFromMessage(null)).toBeNull();
    expect(trackerSnapshotTargetFromMessage({})).toBeNull();
    expect(trackerSnapshotTargetFromMessage({ id: "   " })).toBeNull();
  });

  it("trims id and resolves activeSwipeIndex or swipeCount fallback", () => {
    expect(trackerSnapshotTargetFromMessage({ id: " msg-1 ", activeSwipeIndex: 2, swipeCount: 4 })).toEqual({
      messageId: "msg-1",
      swipeIndex: 2,
    });
    expect(trackerSnapshotTargetFromMessage({ id: "msg-2", swipeCount: 3 })).toEqual({
      messageId: "msg-2",
      swipeIndex: 2,
    });
    expect(trackerSnapshotTargetFromMessage({ id: "msg-3" })).toEqual({
      messageId: "msg-3",
      swipeIndex: 0,
    });
    expect(trackerSnapshotTargetFromMessage({ id: "msg-4", activeSwipeIndex: -1, swipeCount: 0 })).toEqual({
      messageId: "msg-4",
      swipeIndex: 0,
    });
  });
});

describe("resolveVisibleTrackerStateFallbackMessageIds", () => {
  it("returns bootstrap target first followed by deduplicated assistant targets", () => {
    const targets = resolveVisibleTrackerStateFallbackMessageIds([
      { id: "u-1", role: "user", activeSwipeIndex: 0 },
      { id: " a-1 ", role: "assistant", activeSwipeIndex: 1 },
      { id: "a-1", role: "assistant", swipeIndex: 1 },
      { id: "a-2", role: "assistant", swipeIndex: 2 },
      { id: "   ", role: "assistant", activeSwipeIndex: 0 },
      { id: "n-1", role: "narrator", activeSwipeIndex: 0 },
    ]);

    expect(targets).toEqual([
      { messageId: "", swipeIndex: 0 },
      { messageId: "a-1", swipeIndex: 1 },
      { messageId: "a-2", swipeIndex: 2 },
    ]);
  });
});

describe("createTrackerSnapshotReadContext and fallback scans", () => {
  it("lists tracker snapshots for chatId ordered descending and drops non-string messageId rows", async () => {
    const list = vi.fn(async () => [
      { id: "s-2", chatId: "chat-1", messageId: "m-2", swipeIndex: 0, createdAt: "2026-01-02T00:00:00Z" },
      { id: "s-bad", chatId: "chat-1", messageId: 123, swipeIndex: 0, createdAt: "2026-01-03T00:00:00Z" },
      { id: "s-boot", chatId: "chat-1", messageId: "", swipeIndex: 0, createdAt: "2026-01-01T00:00:00Z" },
    ]);
    const storage = { list } as unknown as StorageGateway;

    const context = await createTrackerSnapshotReadContext(storage, "chat-1");

    expect(list).toHaveBeenCalledWith("game-state-snapshots", {
      filters: { chatId: "chat-1", kind: "tracker" },
      orderBy: "createdAt",
      descending: true,
    });
    expect(context.rows.map((row) => row.id)).toEqual(["s-2", "s-boot"]);
  });

  it("scans context rows in getTrackerSnapshotForTarget and returns null for null target", async () => {
    const storage = { list: vi.fn(async () => []) } as unknown as StorageGateway;
    const context = {
      chatId: "chat-1",
      rows: [
        { id: "old", chatId: "chat-1", messageId: "m-1", swipeIndex: 1, location: "Old", createdAt: "2026-01-01T00:00:00Z" },
        { id: "new", chatId: "chat-1", messageId: "m-1", swipeIndex: 1, location: "New", createdAt: "2026-01-02T00:00:00Z" },
      ],
    };

    expect(await getTrackerSnapshotForTarget(storage, "chat-1", null, context)).toBeNull();
    const match = await getTrackerSnapshotForTarget(storage, "chat-1", { messageId: "m-1", swipeIndex: 1 }, context);
    expect(match).toMatchObject({ id: "new", location: "New", messageId: "m-1", swipeIndex: 1 });
  });

  it("selects visibleAnchor first when preferLatestVisible, then newest committed eligible, then newest eligible", async () => {
    const storage = { list: vi.fn(async () => []) } as unknown as StorageGateway;
    const context = {
      chatId: "chat-1",
      rows: [
        {
          id: "s-anchor",
          chatId: "chat-1",
          messageId: "m-2",
          swipeIndex: 0,
          committed: false,
          location: "Anchor",
          createdAt: "2026-01-03T00:00:00Z",
        },
        {
          id: "s-uncommitted",
          chatId: "chat-1",
          messageId: "m-1",
          swipeIndex: 1,
          committed: false,
          location: "Uncommitted",
          createdAt: "2026-01-02T00:00:00Z",
        },
        {
          id: "s-committed",
          chatId: "chat-1",
          messageId: "m-1",
          swipeIndex: 0,
          committed: true,
          location: "Committed",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    };

    const anchorPick = await selectTrackerSnapshotForGeneration(
      storage,
      "chat-1",
      {
        preferLatestVisible: true,
        visibleAnchor: { messageId: "m-2", swipeIndex: 0 },
        excludeMessageId: "m-2",
      },
      context,
    );
    expect(anchorPick).toMatchObject({ id: "s-anchor", location: "Anchor" });

    const committedPick = await selectTrackerSnapshotForGeneration(
      storage,
      "chat-1",
      {
        excludeMessageId: "m-2",
      },
      context,
    );
    expect(committedPick).toMatchObject({ id: "s-committed", location: "Committed" });

    const fallbackUncommitted = await selectTrackerSnapshotForGeneration(
      storage,
      "chat-1",
      {
        fallbackTargets: [{ messageId: "m-1", swipeIndex: 1 }],
      },
      context,
    );
    expect(fallbackUncommitted).toMatchObject({ id: "s-uncommitted", location: "Uncommitted" });
  });
});

describe("commitTrackerSnapshotForTarget", () => {
  it("returns null when missing, returns existing when already committed, and saves committed=true otherwise", async () => {
    const saveTrackerSnapshot = vi.fn(async (_chatId: string, snapshot: Record<string, unknown>) => snapshot);
    const getTrackerSnapshot = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "s-1", chatId: "chat-1", messageId: "m-1", swipeIndex: 0, committed: true })
      .mockResolvedValueOnce({ id: "s-2", chatId: "chat-1", messageId: "m-2", swipeIndex: 0, committed: false });
    const storage = { getTrackerSnapshot, saveTrackerSnapshot } as unknown as StorageGateway;

    expect(await commitTrackerSnapshotForTarget(storage, "chat-1", { messageId: "m-0", swipeIndex: 0 })).toBeNull();

    const alreadyCommitted = await commitTrackerSnapshotForTarget(storage, "chat-1", {
      messageId: "m-1",
      swipeIndex: 0,
    });
    expect(alreadyCommitted?.committed).toBe(true);
    expect(saveTrackerSnapshot).not.toHaveBeenCalled();

    const newlyCommitted = await commitTrackerSnapshotForTarget(storage, "chat-1", {
      messageId: "m-2",
      swipeIndex: 0,
    });
    expect(newlyCommitted?.committed).toBe(true);
    expect(saveTrackerSnapshot).toHaveBeenCalledTimes(1);
    expect(saveTrackerSnapshot).toHaveBeenCalledWith(
      "chat-1",
      expect.objectContaining({ messageId: "m-2", swipeIndex: 0, committed: true }),
    );
  });
});

describe("copyTrackerSnapshotsForRebasedMessages", () => {
  it("rebases matching rows with id stripped, continues on individual create failure, and returns newest assistant active swipe", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const list = vi.fn(async () => [
      {
        id: "old-3",
        chatId: "src-chat",
        messageId: "src-2",
        swipeIndex: 1,
        location: "Failing Row",
        createdAt: "2026-01-03T00:00:00Z",
      },
      {
        id: "old-2",
        chatId: "src-chat",
        messageId: "src-2",
        swipeIndex: 0,
        location: "Active Swipe",
        createdAt: "2026-01-02T00:00:00Z",
      },
      {
        id: "old-1",
        chatId: "src-chat",
        messageId: "src-1",
        swipeIndex: 0,
        location: "Earlier Turn",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);
    const create = vi.fn(async (_entity: string, value: Record<string, unknown>) => {
      if (value.location === "Failing Row") throw new Error("disk full");
      return { id: `copied-${value.messageId}-${value.swipeIndex}`, ...value };
    });
    const storage = { list, create } as unknown as StorageGateway;

    const latest = await copyTrackerSnapshotsForRebasedMessages(storage, "src-chat", "dst-chat", [
      { sourceMessageId: "src-1", targetMessageId: "dst-1", role: "assistant", activeSwipeIndex: 0 },
      { sourceMessageId: "src-2", targetMessageId: "dst-2", role: "assistant", activeSwipeIndex: 0 },
    ]);

    expect(create).toHaveBeenCalledTimes(3);
    for (const [, payload] of create.mock.calls) {
      expect(payload).not.toHaveProperty("id");
      expect(payload.chatId).toBe("dst-chat");
    }
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(latest).toMatchObject({ chatId: "dst-chat", messageId: "dst-2", swipeIndex: 0, location: "Active Swipe" });
    warnSpy.mockRestore();
  });
});

describe("persistTrackerSnapshotForTurn — patches, overrides, and normalization", () => {
  it("returns null without writing when target has empty messageId, results are empty, or no patch applies", async () => {
    const storage = createTrackerStorage();

    expect(await persistTrackerSnapshotForTurn(storage, "chat-1", { messageId: "  ", swipeIndex: 0 }, [])).toBeNull();
    expect(await persistTrackerSnapshotForTurn(storage, "chat-1", { messageId: "m-1", swipeIndex: 0 }, [])).toBeNull();

    const failedResult: AgentResult = {
      agentId: "world-state",
      agentType: "world-state",
      type: "game_state_update",
      success: false,
      error: "timeout",
      data: { location: "Ignored" },
      tokensUsed: 0,
      durationMs: 0,
    };
    expect(
      await persistTrackerSnapshotForTurn(storage, "chat-1", { messageId: "m-1", swipeIndex: 0 }, [failedResult]),
    ).toBeNull();
    expect(storage.saveTrackerSnapshot).not.toHaveBeenCalled();
    expect(storage.update).not.toHaveBeenCalled();
  });

  it("applies all 5 agent patch types, enforces manual overrides, normalizes malformed fields, mirrors chat, and invokes onSavedSnapshot", async () => {
    const storage = createTrackerStorage();
    const onSavedSnapshot = vi.fn();
    const baseSnapshot = {
      id: "prev-id",
      chatId: "chat-1",
      messageId: "prev-msg",
      swipeIndex: 0,
      date: "Day 1",
      time: "08:00",
      location: "Tavern",
      weather: "Clear",
      temperature: "20°C",
      manualOverrides: {
        " location ": "  Locked Citadel  ",
        "   ": "ignored",
        emptyVal: "   ",
      },
      presentCharacters: [
        {
          characterId: "c-1",
          name: "Mira",
          emoji: "*",
          mood: "calm",
          appearance: null,
          outfit: null,
          avatarPath: "/avatars/mira.png",
          portraitFocusX: 40,
          portraitFocusY: 25,
          portraitZoom: 1.2,
          customFields: {},
          stats: [],
          thoughts: null,
        },
      ],
      recentEvents: [],
      playerStats: null,
      personaStats: null,
      committed: true,
      createdAt: "2026-01-01T00:00:00Z",
    };

    const results: AgentResult[] = [
      {
        agentId: "world-state",
        agentType: "world-state",
        type: "game_state_update",
        success: true,
        error: null,
        data: { location: "Harbor", weather: "Rainy", temperature: "14°C" },
        tokensUsed: 10,
        durationMs: 10,
      },
      {
        agentId: "character-tracker",
        agentType: "character-tracker",
        type: "character_tracker_update",
        success: true,
        error: null,
        data: {
          presentCharacters: [
            {
              characterId: "c-1",
              name: "Mira",
              mood: "alert",
              portraitFocusX: Number.NaN,
              portraitZoom: Number.POSITIVE_INFINITY,
            },
          ],
        },
        tokensUsed: 10,
        durationMs: 10,
      },
      {
        agentId: "persona-stats",
        agentType: "persona-stats",
        type: "persona_stats_update",
        success: true,
        error: null,
        data: {
          status: "Rested",
          inventory: [{ name: "Lantern", quantity: 1 }],
          personaStats: [{ name: "Energy", value: 80, max: 100 }],
        },
        tokensUsed: 10,
        durationMs: 10,
      },
      {
        agentId: "custom-tracker",
        agentType: "custom-tracker",
        type: "custom_tracker_update",
        success: true,
        error: null,
        data: {
          fields: [{ name: "Gold", value: "42" }],
        },
        tokensUsed: 10,
        durationMs: 10,
      },
      {
        agentId: "quest",
        agentType: "quest",
        type: "quest_update",
        success: true,
        error: null,
        data: {
          updates: [
            { action: "create", questName: "Find the Key", objectives: [{ text: "Search dock", completed: true }] },
            { action: "complete", questName: "Find the Key" },
          ],
        },
        tokensUsed: 10,
        durationMs: 10,
      },
    ];

    const saved = await persistTrackerSnapshotForTurn(
      storage,
      "chat-1",
      { messageId: "msg-2", swipeIndex: 1 },
      results,
      {
        baseSnapshot,
        sourceText: "Cold rain dropped the temperature to 14°C.",
        onSavedSnapshot,
        autoRemoveFullyCompletedQuests: true,
      },
    );

    expect(saved).not.toBeNull();
    expect(saved?.id).toBe("");
    expect(saved?.committed).toBe(false);
    expect(saved?.location).toBe("Locked Citadel");
    expect(saved?.weather).toBe("Rainy");
    expect(saved?.temperature).toBe("14°C");
    expect(saved?.manualOverrides).toEqual({ location: "Locked Citadel" });
    expect(saved?.presentCharacters[0]).toMatchObject({
      characterId: "c-1",
      name: "Mira",
      mood: "alert",
      avatarPath: "/avatars/mira.png",
      portraitFocusX: 40,
      portraitFocusY: 25,
      portraitZoom: 1.2,
    });
    expect(saved?.playerStats?.status).toBe("Rested");
    expect(saved?.playerStats?.inventory[0]).toMatchObject({ name: "Lantern", quantity: 1 });
    expect(saved?.playerStats?.customTrackerFields?.[0]).toMatchObject({ name: "Gold", value: "42" });
    expect(saved?.playerStats?.activeQuests).toEqual([]);
    expect(saved?.personaStats?.[0]).toMatchObject({ name: "Energy", value: 80, max: 100 });
    expect(storage.saveTrackerSnapshot).toHaveBeenCalledTimes(1);
    expect(storage.update).toHaveBeenCalledWith("chats", "chat-1", { gameState: saved });
    expect(onSavedSnapshot).toHaveBeenCalledTimes(1);
  });

  it("preserves id, committed=true, and createdAt when updating an existing committed snapshot", async () => {
    const baseStorage = createTrackerStorage();
    const existingRow = {
      id: "snap-committed-1",
      chatId: "chat-1",
      messageId: "msg-1",
      swipeIndex: 0,
      date: "Day 2",
      time: "10:00",
      location: "Library",
      weather: "Clear",
      temperature: "21°C",
      presentCharacters: [],
      recentEvents: [],
      playerStats: null,
      personaStats: null,
      committed: true,
      manualOverrides: { location: "Secret Library" },
      createdAt: "2026-02-01T12:00:00.000Z",
    };
    const storage = {
      ...baseStorage,
      getTrackerSnapshot: vi.fn(async () => existingRow),
    } as unknown as StorageGateway;

    const result: AgentResult = {
      agentId: "world-state",
      agentType: "world-state",
      type: "game_state_update",
      success: true,
      error: null,
      data: { location: null, weather: "Foggy" },
      tokensUsed: 5,
      durationMs: 5,
    };

    const saved = await persistTrackerSnapshotForTurn(storage, "chat-1", { messageId: "msg-1", swipeIndex: 0 }, [
      result,
    ]);

    expect(saved).toMatchObject({
      id: "snap-committed-1",
      committed: true,
      createdAt: "2026-02-01T12:00:00.000Z",
      date: "Day 2",
      time: "10:00",
      location: "Secret Library",
      weather: "Foggy",
      temperature: "21°C",
    });
  });

  it("strips prototype-shadowing keys from manualOverrides and customFields", async () => {
    const storage = createTrackerStorage();
    const result: AgentResult = {
      agentId: "character-tracker",
      agentType: "character-tracker",
      type: "character_tracker_update",
      success: true,
      error: null,
      data: {
        presentCharacters: [
          {
            name: "Mira",
            customFields: JSON.parse(
              '{"__proto__":"evil","constructor":"evil","prototype":"evil","toString":"evil","valueOf":"evil","hasOwnProperty":"evil","guild":"Lantern"}',
            ),
          },
        ],
      },
      tokensUsed: 0,
      durationMs: 0,
    };

    const baseSnapshot = {
      id: "snap-1",
      chatId: "chat-1",
      messageId: "msg-0",
      swipeIndex: 0,
      date: null,
      time: null,
      location: null,
      weather: null,
      temperature: null,
      presentCharacters: [],
      recentEvents: [],
      playerStats: null,
      personaStats: null,
      manualOverrides: JSON.parse(
        '{"__proto__":"x","constructor":"x","prototype":"x","toString":"x","valueOf":"x","hasOwnProperty":"x","weather":"Storm"}',
      ),
      createdAt: "2026-01-01T00:00:00Z",
    };

    const saved = await persistTrackerSnapshotForTurn(
      storage,
      "chat-1",
      { messageId: "msg-1", swipeIndex: 0 },
      [null as unknown as AgentResult, result],
      { baseSnapshot },
    );

    expect(Object.keys(saved?.manualOverrides ?? {})).toEqual(["weather"]);
    expect(Object.keys(saved?.presentCharacters[0]?.customFields ?? {})).toEqual(["guild"]);
  });
});

describe("adversary and boundary regressions", () => {
  it("rejects whitespace-only or non-string targets while allowing exact empty bootstrap target", async () => {
    const context = {
      chatId: "chat-1",
      rows: [
        { id: "boot", chatId: "chat-1", messageId: "", swipeIndex: 0, location: "Start", createdAt: "2026-01-01T00:00:00Z" },
      ],
    };
    const storage = {
      list: vi.fn(async () => context.rows),
      saveTrackerSnapshot: vi.fn(async (_c: string, s: Record<string, unknown>) => s),
    } as unknown as StorageGateway;

    expect(await getTrackerSnapshotForTarget(storage, "chat-1", { messageId: "   ", swipeIndex: 0 }, context)).toBeNull();
    expect(
      await getTrackerSnapshotForTarget(storage, "chat-1", { messageId: 123 as unknown as string, swipeIndex: 0 }, context),
    ).toBeNull();
    expect(await commitTrackerSnapshotForTarget(storage, "chat-1", { messageId: "   ", swipeIndex: 0 })).toBeNull();

    const boot = await getTrackerSnapshotForTarget(storage, "chat-1", { messageId: "", swipeIndex: 0 }, context);
    expect(boot).toMatchObject({ id: "boot", messageId: "", location: "Start" });
  });

  it("enforces excludeMessageId alongside fallbackTargets and ignores null fallback entries", async () => {
    const storage = { list: vi.fn(async () => []) } as unknown as StorageGateway;
    const context = {
      chatId: "chat-1",
      rows: [
        { id: "s-2", chatId: "chat-1", messageId: "m-2", swipeIndex: 0, committed: true, createdAt: "2026-01-02T00:00:00Z" },
        { id: "s-1", chatId: "chat-1", messageId: "m-1", swipeIndex: 0, committed: true, createdAt: "2026-01-01T00:00:00Z" },
      ],
    };

    const picked = await selectTrackerSnapshotForGeneration(
      storage,
      "chat-1",
      {
        excludeMessageId: "m-2",
        fallbackTargets: [
          null as unknown as { messageId: string; swipeIndex: number },
          { messageId: "m-2", swipeIndex: 0 },
          { messageId: "m-1", swipeIndex: 0 },
        ],
      },
      context,
    );
    expect(picked).toMatchObject({ id: "s-1", messageId: "m-1" });
  });

  it("handles minimal create ack, skips self-copy duplicates, and ignores null message entries", async () => {
    const rows = [
      { id: "orig-1", chatId: "chat-1", messageId: "m-1", swipeIndex: 0, location: "Keep", createdAt: "2026-01-01T00:00:00Z" },
      { id: "orig-2", chatId: "chat-1", messageId: "m-2", swipeIndex: 0, location: "Rebased", createdAt: "2026-01-02T00:00:00Z" },
    ];
    const create = vi.fn(async () => ({ id: "ack-only" }));
    const storage = {
      list: vi.fn(async () => rows),
      create,
    } as unknown as StorageGateway;

    const result = await copyTrackerSnapshotsForRebasedMessages(storage, "chat-1", "chat-1", [
      null as unknown as { sourceMessageId: string; targetMessageId: string },
      { sourceMessageId: "m-1", targetMessageId: "m-1", role: "assistant", activeSwipeIndex: 0 },
      { sourceMessageId: "m-2", targetMessageId: "m-2-copy", role: "assistant", activeSwipeIndex: 0 },
    ]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      id: "ack-only",
      chatId: "chat-1",
      messageId: "m-2-copy",
      swipeIndex: 0,
      location: "Rebased",
    });

    expect(
      resolveVisibleTrackerStateFallbackMessageIds([
        null as unknown as { role?: unknown; id?: unknown },
        { role: "assistant", id: "m-1", activeSwipeIndex: 0 },
      ]),
    ).toEqual([
      { messageId: "", swipeIndex: 0 },
      { messageId: "m-1", swipeIndex: 0 },
    ]);
  });
});
