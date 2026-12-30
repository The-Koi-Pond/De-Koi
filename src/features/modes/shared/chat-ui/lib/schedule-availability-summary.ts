import type { ScheduleBlock } from "./chat-settings-metadata";

export type AvailabilityKey = "available" | "delayed" | "busy" | "unavailable";

const WEEKDAY_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const JS_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const TIME_RANGE_PATTERN = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;

export function availabilityKeyForStatus(status: ScheduleBlock["status"] | string): AvailabilityKey {
  switch (status) {
    case "online":
      return "available";
    case "idle":
      return "delayed";
    case "dnd":
      return "busy";
    case "offline":
      return "unavailable";
    default:
      return "available";
  }
}

export function availabilityLabelForKey(key: AvailabilityKey): string {
  switch (key) {
    case "available":
      return "Available";
    case "delayed":
      return "Delayed";
    case "busy":
      return "Busy";
    case "unavailable":
      return "Unavailable";
  }
}

function parseTimeRangeMinutes(time: string): { start: number; end: number } | null {
  const match = time.trim().match(TIME_RANGE_PATTERN);
  if (!match) return null;
  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const endHour = Number(match[3]);
  const endMinute = Number(match[4]);

  const validStart = startHour >= 0 && startHour <= 23 && startMinute >= 0 && startMinute <= 59;
  const validEnd =
    (endHour >= 0 && endHour <= 23 && endMinute >= 0 && endMinute <= 59) || (endHour === 24 && endMinute === 0);
  if (!validStart || !validEnd) return null;

  return {
    start: startHour * 60 + startMinute,
    end: endHour * 60 + endMinute,
  };
}

function findActiveBlock(daysMap: Record<string, ScheduleBlock[] | undefined>, now: Date): ScheduleBlock | null {
  const dayIndex = now.getDay();
  const todayName = JS_DAY_NAMES[dayIndex]!;
  const prevDayName = JS_DAY_NAMES[(dayIndex + 6) % 7]!;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todayBlocks = Array.isArray(daysMap[todayName]) ? daysMap[todayName]! : [];
  for (const block of todayBlocks) {
    const range = parseTimeRangeMinutes(block.time);
    if (!range || range.start === range.end) continue;
    if (range.start < range.end) {
      if (nowMinutes >= range.start && nowMinutes < range.end) {
        return block;
      }
    } else if (nowMinutes >= range.start) {
      return block;
    }
  }

  const prevDayBlocks = Array.isArray(daysMap[prevDayName]) ? daysMap[prevDayName]! : [];
  for (const block of prevDayBlocks) {
    const range = parseTimeRangeMinutes(block.time);
    if (!range || range.start <= range.end) continue;
    if (nowMinutes < range.end) {
      return block;
    }
  }

  return null;
}

export function summarizeCharacterAvailability(
  schedule: {
    days: Record<string, ScheduleBlock[] | undefined>;
    weekStart?: string;
    inactivityThresholdMinutes?: number;
    idleResponseDelayMinutes?: number;
    dndResponseDelayMinutes?: number;
    talkativeness?: number;
  },
  now: Date = new Date(),
) {
  const counts: Record<AvailabilityKey, number> = {
    available: 0,
    delayed: 0,
    busy: 0,
    unavailable: 0,
  };

  let activeDays = 0;
  let totalBlocks = 0;

  const days = WEEKDAY_ORDER.map((day) => {
    const rawBlocks = Array.isArray(schedule.days[day]) ? schedule.days[day]! : [];
    if (rawBlocks.length > 0) {
      activeDays += 1;
    }
    totalBlocks += rawBlocks.length;

    const blocks = rawBlocks.map((block) => {
      const key = availabilityKeyForStatus(block.status);
      counts[key] += 1;
      return {
        key,
        label: availabilityLabelForKey(key),
        activity: block.activity,
        time: block.time,
      };
    });

    return { day, blocks };
  });

  const activeBlock = findActiveBlock(schedule.days, now);
  const currentKey: AvailabilityKey = activeBlock ? availabilityKeyForStatus(activeBlock.status) : "available";
  const currentLabel = `${availabilityLabelForKey(currentKey)} now`;
  const currentActivity = activeBlock?.activity.trim() || "free time";
  const currentMessage = `${currentLabel}: ${currentActivity}.`;

  return {
    current: {
      key: currentKey,
      label: currentLabel,
      activity: currentActivity,
      message: currentMessage,
    },
    counts,
    activeDays,
    totalBlocks,
    days,
  };
}
