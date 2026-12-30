// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "./chat.store";
import { useAgentStore } from "./agent.store";
import { useTranslationStore } from "./translation.store";
import { useGalleryStore } from "./gallery.store";
import { useDialogStore } from "./dialog.store";
import { useUIStore } from "./ui.store";
import {
  clampImageDimension,
  closeDetailRouteState,
  getTrackerPanelWidthForProfile,
  normalizeTrackerPanelSectionOrder,
  normalizeTrackerPanelSizeProfile,
  normalizeUserQuickReplyActions,
  openDetailRouteState,
} from "./ui/model";
import { migrateUiState, partializeSetupJourneyState, partializeUiState } from "./ui/persistence";

describe("TB-2a shared stores golden contract", () => {
  beforeEach(() => {
    localStorage.clear();
    useChatStore.getState().reset();
    useAgentStore.getState().reset();
    useTranslationStore.getState().clearAll();
    useDialogStore.getState().closeDialog();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("chat.store", () => {
    it("persists active chat id, restores per-chat streaming state on switch, and clears unread", () => {
      const store = useChatStore.getState();
      const ctrl = new AbortController();
      store.setActiveChatId("chat-a");
      expect(localStorage.getItem("marinara-active-chat-id")).toBe("chat-a");

      store.setAbortController("chat-b", ctrl);
      store.setPerChatTyping("chat-b", "Mira");
      store.appendStreamBuffer("hello ", "chat-b");
      store.appendThinkingBuffer("hmm ", "chat-b");
      store.setRegenerateMessageId("msg-9", "chat-b");
      store.setStreamingCharacterId("char-2", "chat-b");
      store.incrementUnread("chat-b");
      store.addNotification("chat-b", "Mira", "/a.png");

      // Switching to chat-b restores all per-chat state and clears unread/notifications
      store.setActiveChatId("chat-b");
      const next = useChatStore.getState();
      expect(next.isStreaming).toBe(true);
      expect(next.streamingChatId).toBe("chat-b");
      expect(next.typingCharacterName).toBe("Mira");
      expect(next.streamBuffer).toBe("hello ");
      expect(next.thinkingBuffer).toBe("hmm ");
      expect(next.regenerateMessageId).toBe("msg-9");
      expect(next.streamingCharacterId).toBe("char-2");
      expect(next.unreadCounts.has("chat-b")).toBe(false);
      expect(next.chatNotifications.has("chat-b")).toBe(false);

      // stopGeneration aborts active chat controller first
      next.stopGeneration();
      expect(ctrl.signal.aborted).toBe(true);
    });

    it("manages targeted newChatSetupIntent and consumes it atomically", () => {
      const store = useChatStore.getState();
      store.setShouldOpenSettings(true, "chat-1");
      store.setShouldOpenWizard(true, "chat-1");
      store.setShouldOpenWizardInShortcutMode(true, "chat-1");

      expect(useChatStore.getState().newChatSetupIntent).toEqual({
        chatId: "chat-1",
        openSettings: true,
        openWizard: true,
        shortcutMode: true,
      });

      expect(useChatStore.getState().consumeNewChatSetupIntent("other")).toBeNull();
      const consumed = useChatStore.getState().consumeNewChatSetupIntent("chat-1");
      expect(consumed).toEqual({
        chatId: "chat-1",
        openSettings: true,
        openWizard: true,
        shortcutMode: true,
      });
      expect(useChatStore.getState().newChatSetupIntent).toBeNull();
      expect(useChatStore.getState().shouldOpenSettings).toBe(false);
      expect(useChatStore.getState().shouldOpenWizard).toBe(false);
      expect(useChatStore.getState().shouldOpenWizardInShortcutMode).toBe(false);
    });

    it("hydrates unread counts, respects dismissed notifications, and prunes unknown chats", () => {
      const store = useChatStore.getState();
      store.setActiveChatId("active-chat");
      store.dismissNotification("dismissed-chat");
      store.incrementUnread("stale-chat");

      store.hydrateUnread(
        [
          { chatId: "active-chat", count: 3, characterName: "A", avatarUrl: null },
          { chatId: "dismissed-chat", count: 2, characterName: "B", avatarUrl: null },
          { chatId: "unread-chat", count: 5, characterName: "C", avatarUrl: "/c.png" },
        ],
        ["active-chat", "dismissed-chat", "unread-chat"],
      );

      const s = useChatStore.getState();
      expect(s.unreadCounts.has("active-chat")).toBe(false);
      expect(s.unreadCounts.has("stale-chat")).toBe(false);
      expect(s.unreadCounts.get("dismissed-chat")).toBe(2);
      expect(s.chatNotifications.has("dismissed-chat")).toBe(false);
      expect(s.unreadCounts.get("unread-chat")).toBe(5);
      expect(s.chatNotifications.get("unread-chat")?.count).toBe(5);
    });

    it("saves and clears drafts in localStorage and increments goto tokens", () => {
      const store = useChatStore.getState();
      store.setInputDraft("c1", "draft text");
      expect(JSON.parse(localStorage.getItem("marinara-input-drafts") ?? "[]")).toEqual([["c1", "draft text"]]);
      store.clearInputDraft("c1");
      expect(localStorage.getItem("marinara-input-drafts")).toBeNull();

      store.requestGotoMessage("c1", 42);
      const t1 = useChatStore.getState().gotoRequest?.token ?? 0;
      store.requestGotoMessage("c1", 42);
      const t2 = useChatStore.getState().gotoRequest?.token ?? 0;
      expect(t2).toBe(t1 + 1);
      store.clearGotoRequest();
      expect(useChatStore.getState().gotoRequest).toBeNull();
    });
  });

  describe("agent.store", () => {
    it("compacts oversized debug entries, deduplicates thought bubbles by agentId, and caps buffers", () => {
      const store = useAgentStore.getState();
      const longStr = "x".repeat(2000);
      store.addDebugEntry({
        agentType: "world-state",
        phase: "tool",
        message: "ok",
        args: [longStr, { a: { b: { c: { d: 1 } } } }],
      } as never);

      const entry = useAgentStore.getState().debugLog[0];
      expect(typeof entry.args?.[0]).toBe("string");
      expect(entry.args?.[0]).toContain("[debug output truncated: 500 more characters]");
      expect((entry.args?.[1] as { a: { b: { c: unknown } } }).a.b.c).toBe("[debug output truncated: nested value]");

      store.addThoughtBubble("a1", "Alpha", "first");
      store.addThoughtBubble("a1", "Alpha", "updated");
      expect(useAgentStore.getState().thoughtBubbles).toHaveLength(1);
      expect(useAgentStore.getState().thoughtBubbles[0].content).toBe("updated");

      store.setFailedAgentTypes(["world-state"]);
      expect(useAgentStore.getState().failedAgentFailures[0]).toEqual({
        agentType: "world-state",
        agentName: "world-state",
        error: null,
        reasonLabel: null,
      });
    });
  });

  describe("translation.store", () => {
    it("seeds from string/object extras while letting existing translations win", () => {
      const store = useTranslationStore.getState();
      store.setTranslation("m1", "live override");
      store.seedFromMessages([
        { id: "m1", extra: JSON.stringify({ translation: "seeded m1" }) },
        { id: "m2", extra: { translation: "seeded m2" } },
        { id: "m3", extra: "{bad json" },
      ]);

      expect(useTranslationStore.getState().translations).toEqual({
        m1: "live override",
        m2: "seeded m2",
      });
    });
  });

  describe("gallery.store & dialog.store", () => {
    it("enforces exclusive per-chat illustration lock and releases on throw", async () => {
      const store = useGalleryStore.getState();
      await expect(store.runIllustration("   ", () => 1)).rejects.toThrow(
        "Cannot start illustration without a chat id.",
      );

      let release!: () => void;
      const blocker = new Promise<string>((resolve) => {
        release = () => resolve("done");
      });

      const first = store.runIllustration("chat-g", () => blocker);
      await expect(store.runIllustration("chat-g", () => "second")).rejects.toThrow(
        "Illustration is already generating for this chat.",
      );
      release();
      await expect(first).resolves.toBe("done");
      expect(useGalleryStore.getState().illustratingChatIds).not.toContain("chat-g");

      useDialogStore.getState().openDialog({ kind: "alert", message: "Hi" });
      expect(useDialogStore.getState().dialog?.kind).toBe("alert");
      useDialogStore.getState().closeDialog();
      expect(useDialogStore.getState().dialog).toBeNull();
    });
  });

  describe("ui/model, ui/persistence & ui.store", () => {
    it("normalizes tracker profiles, section order, dimensions, and quick replies", () => {
      expect(clampImageDimension(30)).toBe(64);
      expect(clampImageDimension(9999)).toBe(4096);
      expect(getTrackerPanelWidthForProfile("compact")).toBe(280);
      expect(normalizeTrackerPanelSizeProfile("invalid", 290)).toBe("compact");
      expect(normalizeTrackerPanelSizeProfile("invalid", 400)).toBe("expanded");
      expect(normalizeTrackerPanelSectionOrder(["quests", "quests", "world"])).toEqual([
        "quests",
        "world",
        "persona",
        "characters",
        "custom",
      ]);

      const actions = normalizeUserQuickReplyActions([
        { id: "a", label: "Act", commandTemplate: "/go", scope: "global", iconId: "unknown" },
        { id: "a", label: "Dup", commandTemplate: "/dup", scope: "global" },
        { id: "b", label: "BadMode", commandTemplate: "/m", scope: "mode" },
        { id: "c", label: "ChatOk", commandTemplate: "/c", scope: "chat", chatId: "chat-1", enabled: false },
      ]);
      expect(actions).toEqual([
        {
          id: "a",
          label: "Act",
          iconId: "wand",
          commandTemplate: "/go",
          includeDraft: false,
          scope: "global",
          enabled: true,
        },
        {
          id: "c",
          label: "ChatOk",
          iconId: "wand",
          commandTemplate: "/c",
          includeDraft: false,
          scope: "chat",
          chatId: "chat-1",
          enabled: false,
        },
      ]);
    });

    it("migrates legacy UI state keys, game-asset backgrounds, and defaults", () => {
      const migrated = migrateUiState({
        chibiDekiEnabled: true,
        spotifyPlayerEnabled: true,
        sidebarWidth: 280,
        trackerPanelWidth: 410,
        showTimestamps: false,
        chatBackground: "marinara-game-asset:__user_bg__/forest.png",
        imagePromptFormat: "tags",
        userStatusManual: "dnd",
        tranceAmbienceVolume: 5,
      });

      expect((migrated as Record<string, unknown>).chibiDekiEnabled).toBeUndefined();
      expect((migrated as Record<string, unknown>).spotifyPlayerEnabled).toBeUndefined();
      expect(migrated.musicPlayerEnabled).toBe(true);
      expect(migrated.sidebarWidth).toBe(320);
      expect(migrated.trackerPanelSizeProfile).toBe("expanded");
      expect(migrated.showTimestamps).toBe(true);
      expect(migrated.chatBackground).toContain("forest.png");
      expect(migrated.imageStyleProfiles?.defaultProfileId).toBe("danbooru");
      expect(migrated.userStatusManual).toBe("dnd");
      expect(migrated.userStatus).toBe("dnd");
      expect(migrated.followSystemTheme).toBe(false);
      expect(migrated.tranceAmbienceVolume).toBe(1);

      const retiredOther = migrateUiState({ chatBackground: "marinara-game-asset:scene/deleted.png" });
      expect(retiredOther.chatBackground).toBeNull();
    });

    it("partializes setup journey state and UI state cleanly", () => {
      const sj = partializeSetupJourneyState({
        intent: {
          journeyId: "j1",
          mode: "roleplay",
          originCharacterId: "c1",
          selectedConnectionId: "conn1",
          dismissed: false,
          completed: false,
        },
        recovery: { createdChatId: "ch1", journeyId: "j1", stage: "created" },
      });
      expect(sj.recovery).toEqual({ createdChatId: "ch1", journeyId: "j1", stage: "created" });

      const partial = partializeUiState(useUIStore.getState());
      expect("modal" in partial).toBe(false);
      expect("characterDetailId" in partial).toBe(false);
      expect(partial.sidebarWidth).toBe(useUIStore.getState().sidebarWidth);
    });

    it("handles DND locking, mobile detail routing, and tracker enabled guards in useUIStore", () => {
      const ui = useUIStore.getState();
      ui.setTrackerPanelEnabled(false);
      ui.setTrackerPanelOpen(true);
      expect(useUIStore.getState().trackerPanelOpen).toBe(false);
      ui.setTrackerPanelEnabled(true);

      ui.setUserStatusManual("dnd");
      ui.setUserStatus("idle");
      expect(useUIStore.getState().userStatus).toBe("dnd");
      ui.setUserStatusManual("active");
      ui.setUserStatus("idle");
      expect(useUIStore.getState().userStatus).toBe("idle");

      const originalWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
      try {
        const opened = openDetailRouteState(
          { rightPanelOpen: true, rightPanel: "characters", mobileDetailOriginPanel: null },
          { characterDetailId: "char-1" },
        );
        expect(opened.rightPanelOpen).toBe(false);
        expect(opened.mobileDetailOriginPanel).toBe("characters");

        const closed = closeDetailRouteState({ mobileDetailOriginPanel: "characters" }, { characterDetailId: null });
        expect(closed.rightPanelOpen).toBe(true);
        expect(closed.rightPanel).toBe("characters");
      } finally {
        Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true });
      }
    });
  });
});
