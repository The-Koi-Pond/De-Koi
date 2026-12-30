import { describe, expect, it, vi } from "vitest";
import { clearChatActivity, getChatActivityState } from "./autonomous/activity-state";
import {
  clearGenerationInProgress,
  getConversationBusyDelay,
  markGenerationInProgress,
  recordAssistantActivity,
  recordAutonomousClientPresence,
  recordUserActivity,
} from "./autonomous/autonomous.service";
import { parseCharacterCommands, parseDirectMessageCommands, parseReactionEmoji } from "./commands/character-commands";
import { buildImpersonateInstruction } from "./commands/impersonate-prompt";
import { stripConversationPromptTimestamps } from "./core/summaries/transcript-sanitize";
import {
  getAvailabilityAutonomousPolicy,
  getAvailabilityDecision,
  getAvailabilityExplanation,
  getAvailabilityResponseDelay,
  getCurrentStatus,
  getEnabledConversationRoutines,
  getEnabledConversationSchedules,
  getMonday,
  scheduleNeedsRefresh,
  type ConversationRoutine,
  type WeekSchedule,
} from "./schedules/schedule.service";

describe("TB-4 golden regressions", () => {
  it("strips conversation prompt timestamps and date tags cleanly", () => {
    const raw = `<date="2026-04-10">\n[12:01] Hello there\n- [09.30 am] Bullet line\nAlice: [14:22] Hi!\n</date>\n\n\n\nTail`;
    expect(stripConversationPromptTimestamps(raw)).toBe("Hello there\n- Bullet line\nAlice: Hi!\n\nTail");
  });

  it("parses reaction emojis, hidden commands, brackets inside quotes, and direct-message commands", () => {
    expect(parseReactionEmoji(" 😂 ")).toBe("😂");
    expect(parseReactionEmoji("🇺🇸")).toBe("🇺🇸");
    expect(parseReactionEmoji("hi")).toBeNull();
    expect(parseReactionEmoji("😂🔥")).toBeNull();

    const parsed = parseCharacterCommands(
      [
        "Hey!",
        `[schedule_update: status="dnd", activity="rehearsal [stage A]", duration="2h"]`,
        `[selfie: context="mirror shot"]`,
        `[memory: Aria, "Promised to bring snacks"]`,
        `<memory: target="Aria", summary="Likes matcha">`,
        `<influence>[12:00] Keep it cozy</influence>`,
        `<note>[12:05] Met at the cafe</note>`,
        `[react: 😂]`,
        `[scene: scenario="Rainy roof [night]", background="rooftop", plan="talk"]`,
        `[spotify: title=\u201cSong [Remix]\u201d, artist=\u201cArtist\u201d]`,
        `[create_character: name="Koi", description="Status: [VIP]", tags="a, b", talkativeness=1.5, fav=true, depth_prompt_depth=3.9, depth_prompt_role="user"]`,
      ].join("\n"),
      { allowAngleMemoryCommands: true },
    );

    expect(parsed.cleanContent).toBe("Hey!");
    expect(parsed.commands.map((c) => c.type)).toEqual([
      "schedule_update",
      "selfie",
      "memory",
      "memory",
      "influence",
      "note",
      "react",
      "scene",
      "spotify",
      "create_character",
    ]);
    const charCmd = parsed.commands.find((c) => c.type === "create_character");
    expect(charCmd).toMatchObject({
      name: "Koi",
      description: "Status: [VIP]",
      tags: ["a", "b"],
      talkativeness: 1,
      fav: true,
      depthPromptDepth: 3,
      depthPromptRole: "user",
    });

    const dm = parseDirectMessageCommands(
      `Narrative.\n[dm: character="Aria", message="[10:15] On my way!"]\n[dm: character="Broken"]`,
    );
    expect(dm.cleanContent).toBe("Narrative.");
    expect(dm.commands).toHaveLength(1);
    expect(dm.commands[0]).toMatchObject({ type: "dm", character: "Aria", message: "On my way!" });
    expect(dm.invalidCommands).toBe(1);
    expect(dm.invalidCommandRaws).toEqual([`[dm: character="Broken"]`]);
  });

  it("handles impersonate template placeholders and legacy direction unwrapping", () => {
    const out = buildImpersonateInstruction({
      customPrompt: "Write as {{user}}.",
      direction:
        "[Impersonation instruction — write {{user}}'s next response, steering it toward the following: laugh softly]",
      personaName: "Chai",
    });
    expect(out).toBe("Write as Chai. laugh softly.");
  });

  it("computes schedule status including overnight carryover, routine availability, explanations, and policies", () => {
    const monday = getMonday(new Date(2026, 3, 12, 15, 0)); // Sunday Apr 12, 2026 -> Mon Apr 6
    expect(monday.getDay()).toBe(1);
    expect(monday.getHours()).toBe(0);

    const schedule: WeekSchedule = {
      weekStart: monday.toISOString(),
      days: {
        Monday: [{ time: "22:00-06:00", activity: "sleeping", status: "offline" }],
        Tuesday: [{ time: "09:00-12:00", activity: "class", status: "dnd" }],
      },
      inactivityThresholdMinutes: 60,
      idleResponseDelayMinutes: 2,
      dndResponseDelayMinutes: 5,
      talkativeness: 70,
    };

    expect(scheduleNeedsRefresh(schedule, new Date(2026, 3, 12, 12, 0))).toBe(false);
    expect(scheduleNeedsRefresh(schedule, new Date(2026, 3, 13, 0, 1))).toBe(true);
    expect(getCurrentStatus(schedule, new Date(2026, 3, 7, 2, 30))).toEqual({
      status: "offline",
      activity: "sleeping",
    });
    expect(getCurrentStatus(schedule, new Date(2026, 3, 7, 10, 0))).toEqual({
      status: "dnd",
      activity: "class",
    });

    const dndDecision = getAvailabilityDecision(schedule, new Date(2026, 3, 7, 10, 0));
    expect(dndDecision).toMatchObject({
      source: "schedule",
      status: "dnd",
      availability: "busy",
      canReplyNow: false,
      canMessageFirst: true,
      delayKind: "long",
    });
    expect(getAvailabilityExplanation(dndDecision)).toEqual({
      label: "Busy",
      detail: "class",
      message: "Busy: class.",
    });
    expect(getAvailabilityResponseDelay(dndDecision, schedule, false)).toBe(300_000);
    expect(getAvailabilityAutonomousPolicy(dndDecision)).toEqual({
      canMessageFirst: true,
      canJoinCharacterExchange: false,
      inactivityThresholdMultiplier: 3,
    });

    const routine: ConversationRoutine = {
      weekStart: monday.toISOString(),
      generatedAt: monday.toISOString(),
      sleep: "Sleeps late night",
      busy: [{ when: "weekday afternoons", summary: "studio", availability: "delayed" }],
      freeish: ["evenings"],
      replyStyle: "quick",
      checkInStyle: "night",
      socialEnergy: { level: "high", reason: "social" },
      inactivityThresholdMinutes: 45,
      talkativeness: 80,
    };
    const enabledRoutines = getEnabledConversationRoutines({ characterRoutines: { c1: routine } });
    expect(enabledRoutines.c1?.sleep).toBe("Sleeps late night");
    expect(
      getEnabledConversationSchedules({ conversationSchedulesEnabled: false, characterSchedules: { c1: schedule } }),
    ).toEqual({});
    const routineAfternoon = getAvailabilityDecision(routine, new Date(2026, 3, 7, 14, 0));
    expect(routineAfternoon).toMatchObject({ source: "routine", status: "idle", activity: "studio" });
  });

  it("tracks in-memory autonomous activity state and computes busy delay from storage", async () => {
    const chatId = "tb4-golden-chat";
    clearChatActivity(chatId);

    const started = markGenerationInProgress(chatId);
    expect(getChatActivityState(chatId)?.generationInProgressSince).toBe(started);
    clearGenerationInProgress(chatId, started + 1);
    expect(getChatActivityState(chatId)?.generationInProgressSince).toBe(started);
    clearGenerationInProgress(chatId, started);
    expect(getChatActivityState(chatId)?.generationInProgressSince).toBeNull();

    recordUserActivity(chatId);
    recordAssistantActivity(chatId, "c1");
    expect(getChatActivityState(chatId)?.autonomousMessages.get("c1")?.count).toBe(1);
    recordAutonomousClientPresence(chatId, "idle");
    expect(getChatActivityState(chatId)?.clientPresence?.status).toBe("idle");

    const storage = {
      get: vi.fn().mockResolvedValue({
        id: chatId,
        metadata: {},
      }),
    } as never;
    const busy = await getConversationBusyDelay(storage, { chatId, characterId: "c1" });
    expect(busy).toEqual({ delayMs: 0, status: "online", activity: "unknown" });

    clearChatActivity(chatId);
  });
});
