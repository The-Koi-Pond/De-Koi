import { afterEach, describe, expect, it, vi } from "vitest";
import { formatZonedDate, formatZonedIsoDateTime, formatZonedTime, getZonedWeekdayName } from "./timezone";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("zoned time", () => {
  it("formats dates, times, weekdays, and offsets in the named zone", () => {
    const winter = new Date("2026-01-15T23:30:45.000Z");
    const summer = new Date("2026-07-15T23:30:45.000Z");

    expect(formatZonedDate(winter, "America/New_York")).toBe("2026-01-15");
    expect(formatZonedTime(winter, "America/New_York")).toBe("18:30");
    expect(getZonedWeekdayName(winter, "Asia/Tokyo")).toBe("Friday");
    expect(formatZonedIsoDateTime(winter, "America/New_York")).toBe("2026-01-15T18:30:45-05:00");
    expect(formatZonedIsoDateTime(summer, "America/New_York")).toBe("2026-07-15T19:30:45-04:00");
    expect(formatZonedIsoDateTime(winter, "Asia/Kolkata")).toBe("2026-01-16T05:00:45+05:30");
    expect(formatZonedTime(new Date("2026-01-16T00:05:00.000Z"), "UTC")).toBe("00:05");
  });

  it("builds each named zone's formatter once", () => {
    const RealDateTimeFormat = Intl.DateTimeFormat;
    let built = 0;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (
      ...args: ConstructorParameters<typeof Intl.DateTimeFormat>
    ) {
      built += 1;
      return new RealDateTimeFormat(...args);
    } as never);
    const when = new Date("2026-03-01T10:00:00.000Z");
    // A zone this file has not used yet, so no formatter for it is cached.
    for (let index = 0; index < 50; index += 1) {
      formatZonedDate(when, "Pacific/Chatham");
      formatZonedIsoDateTime(when, "Pacific/Chatham");
    }
    expect(formatZonedIsoDateTime(when, "Pacific/Chatham")).toBe("2026-03-01T23:45:00+13:45");
    // One formatter with the weekday and one without for Chatham, plus one for UTC offsets at most.
    expect(built).toBeGreaterThan(0);
    expect(built).toBeLessThanOrEqual(3);
  });

  it("still rejects a zone name that is not real", () => {
    expect(() => formatZonedDate(new Date(), "Not/A_Zone")).toThrow(RangeError);
  });
});
