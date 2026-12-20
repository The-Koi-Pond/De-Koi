import { describe, expect, it } from "vitest";

import type { CanonicalMemoryRecord } from "../contracts/types/memory";
import {
  capturedLifespan,
  isLifespanReviewable,
  isMemoryExpired,
  isMemoryShownAsExpired,
  keptMemoryPayload,
  expiredMemoryPayload,
  mayRetireMemory,
  memoryBelongsInChats,
  memoryLifespan,
  mergeLifespanPayload,
} from "./memory-lifespan";

const SAID_AT = "2026-12-08T23:30:00.000Z";
const NEW_YORK = "America/New_York";
const YEARS_LATER = Date.parse("2036-01-01T00:00:00Z");
const passing = { automatic: true, lifespan: "passing", expiresAt: "2026-12-11T23:30:00.000Z" };

function memory(payload: Record<string, unknown>, overrides: Partial<CanonicalMemoryRecord> = {}) {
  return {
    kind: "fact" as const,
    status: "active" as const,
    tags: ["automatic"],
    provenance: { sourceChatId: "chat-1", messageIds: [] },
    payload,
    ...overrides,
  } as CanonicalMemoryRecord;
}

function captured(lifespan: unknown, expiresOn?: unknown, realDates = true, timeZone = NEW_YORK) {
  return capturedLifespan({ lifespan, expiresOn, saidAt: SAID_AT, timeZone, realDates });
}

describe("memory lifespan", () => {
  it.each([undefined, null, "", "forever", 3, "Passing"])("treats the label %j as lasting", (label) => {
    expect(captured(label)).toEqual({ lifespan: "lasting" });
  });

  it.each([undefined, "Thursday", "2026-13-01", "2026-02-30", "2026-12-07"])(
    "treats a dated memory with the date %j as lasting",
    (expiresOn) => {
      expect(captured("dated", expiresOn)).toEqual({ lifespan: "lasting" });
    },
  );

  it("never gives a story memory a real date", () => {
    expect(captured("dated", "2026-12-10", false)).toEqual({ lifespan: "lasting" });
    expect(captured("passing", undefined, false).lifespan).toBe("passing");
  });

  it("keeps a dated memory through its day and the next one in the user's time zone", () => {
    const fields = captured("dated", "2026-12-10");
    expect(fields).toMatchObject({ lifespan: "dated", saidOn: "2026-12-08", expiresOn: "2026-12-10" });
    const soup = memory({ automatic: true, ...fields });
    expect(isMemoryExpired(soup, Date.parse("2026-12-12T04:59:59Z"))).toBe(false);
    expect(isMemoryExpired(soup, Date.parse("2026-12-12T05:00:00Z"))).toBe(true);
  });

  it("finds local midnight across a clock change", () => {
    // New York is UTC-4 on 2026-10-31 and UTC-5 from 2026-11-01 06:00Z.
    const fields = capturedLifespan({
      lifespan: "dated",
      expiresOn: "2026-10-30",
      saidAt: "2026-10-29T12:00:00Z",
      timeZone: NEW_YORK,
      realDates: true,
    });
    expect(fields.expiresAt).toBe("2026-11-01T04:00:00.000Z");
  });

  it("uses the user's local day, not the server's", () => {
    const lateEvening = { lifespan: "passing", expiresOn: undefined, saidAt: "2026-12-09T03:00:00Z", realDates: true };
    expect(capturedLifespan({ ...lateEvening, timeZone: NEW_YORK }).saidOn).toBe("2026-12-08");
  });

  it("expires a passing memory after three days and a lasting one never", () => {
    const tired = memory({ automatic: true, ...captured("passing") });
    expect(isMemoryExpired(tired, Date.parse("2026-12-11T23:29:59Z"))).toBe(false);
    expect(isMemoryExpired(tired, Date.parse("2026-12-11T23:30:00Z"))).toBe(true);
    expect(isMemoryExpired(memory({ automatic: true, ...captured("lasting") }), YEARS_LATER)).toBe(false);
    expect(isMemoryExpired(memory({ automatic: true }), YEARS_LATER)).toBe(false);
  });

  it.each([
    ["pinned", memory(passing, { status: "pinned" })],
    ["manual", memory({ ...passing, automatic: undefined, manual: true })],
    ["edited", memory({ ...passing, userEdited: true })],
    ["imported", memory({ ...passing, importedFromMemoryId: "other" })],
    ["imported by tag", memory(passing, { tags: ["automatic", "imported"] })],
    ["kept", memory(keptMemoryPayload(passing))],
    ["unreadable expiry", memory({ ...passing, expiresAt: "soon" })],
  ])("never expires a %s memory", (_name, protectedMemory) => {
    expect(memoryLifespan(protectedMemory)).toBe("lasting");
    expect(isMemoryExpired(protectedMemory, YEARS_LATER)).toBe(false);
  });

  it("keeps a restored memory from expiring or reading as expired again", () => {
    const restored = memory(keptMemoryPayload(expiredMemoryPayload(passing)));
    expect(isMemoryShownAsExpired(restored, YEARS_LATER)).toBe(false);
    expect(restored.payload).not.toHaveProperty("staleReason");
  });

  it("does not call a memory stale for another reason expired", () => {
    expect(isMemoryShownAsExpired(memory({ staleReason: "source_message_edited" }, { status: "stale" }), 0)).toBe(
      false,
    );
  });

  it("keeps a passing memory in the chats it came from", () => {
    const tired = memory({ ...passing, sourceChatIds: ["chat-1", "chat-2"] });
    expect(memoryBelongsInChats(tired, new Set(["chat-2"]))).toBe(true);
    expect(memoryBelongsInChats(tired, new Set(["chat-9"]))).toBe(false);
    expect(memoryBelongsInChats(memory({ automatic: true }), new Set(["chat-9"]))).toBe(true);
  });

  it("never shortens a stored lasting memory, and lengthens a passing one", () => {
    const lasting = memory({ automatic: true, staleReason: "source_message_edited" });
    expect(memoryLifespan(memory(mergeLifespanPayload(lasting, passing)))).toBe("lasting");
    expect(memoryLifespan(memory(mergeLifespanPayload(memory(keptMemoryPayload(passing)), passing)))).toBe("lasting");
    expect(
      memoryLifespan(memory(mergeLifespanPayload(memory(passing), { automatic: true, lifespan: "lasting" }))),
    ).toBe("lasting");
    const later = { ...passing, expiresAt: "2026-12-20T00:00:00.000Z" };
    expect(mergeLifespanPayload(memory(passing), later).expiresAt).toBe(later.expiresAt);
    expect(mergeLifespanPayload(memory(later), passing).expiresAt).toBe(later.expiresAt);
  });

  it("lets an expiring memory retire a promise but no other lasting memory", () => {
    expect(mayRetireMemory(memory(passing), memory({ automatic: true }))).toBe(false);
    expect(mayRetireMemory(memory(passing), memory({ automatic: true }, { kind: "promise" }))).toBe(true);
    expect(mayRetireMemory(memory(passing), memory(passing))).toBe(true);
    expect(mayRetireMemory(memory({ automatic: true }), memory({ automatic: true }))).toBe(true);
  });

  it("offers only unlabeled automatic memories for review", () => {
    expect(isLifespanReviewable(memory({ automatic: true }))).toBe(true);
    expect(isLifespanReviewable(memory({ automatic: true, lifespan: "lasting" }))).toBe(false);
    expect(isLifespanReviewable(memory({ automatic: true, userEdited: true }))).toBe(false);
    expect(isLifespanReviewable(memory({ automatic: true, storyProjectionVersion: 1 }))).toBe(false);
    expect(isLifespanReviewable(memory({ manual: true }))).toBe(false);
  });
});
