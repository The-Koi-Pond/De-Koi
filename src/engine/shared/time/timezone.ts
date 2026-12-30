const MAX_TIMEZONE_LENGTH = 100;
const MAX_CACHED_FORMATTERS = 64;

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const weekdayFormatterCache = new Map<string, Intl.DateTimeFormat>();

function setWithLimit<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.size >= MAX_CACHED_FORMATTERS) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

function getPartsFormatter(timeZone?: string): Intl.DateTimeFormat {
  if (!timeZone) {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }

  const cached = partsFormatterCache.get(timeZone);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  setWithLimit(partsFormatterCache, timeZone, formatter);
  return formatter;
}

function getWeekdayFormatter(timeZone?: string): Intl.DateTimeFormat {
  if (!timeZone) {
    return new Intl.DateTimeFormat("en-US", { weekday: "long" });
  }

  const cached = weekdayFormatterCache.get(timeZone);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" });
  setWithLimit(weekdayFormatterCache, timeZone, formatter);
  return formatter;
}

interface ZonedParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

function getZonedParts(date: Date, timeZone?: string): ZonedParts {
  const formatter = getPartsFormatter(timeZone);
  const parts = formatter.formatToParts(date);
  let year = "0000";
  let month = "01";
  let day = "01";
  let hour = "00";
  let minute = "00";
  let second = "00";

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = part.value.padStart(4, "0");
        break;
      case "month":
        month = part.value.padStart(2, "0");
        break;
      case "day":
        day = part.value.padStart(2, "0");
        break;
      case "hour":
        hour = part.value === "24" ? "00" : part.value.padStart(2, "0");
        break;
      case "minute":
        minute = part.value.padStart(2, "0");
        break;
      case "second":
        second = part.value.padStart(2, "0");
        break;
    }
  }

  return { year, month, day, hour, minute, second };
}

function zonedOffsetMs(date: Date, parts: ZonedParts): number {
  const localAsUtcMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const instantWholeSecondsMs = Math.floor(date.getTime() / 1000) * 1000;
  return localAsUtcMs - instantWholeSecondsMs;
}

export function normalizeUserTimeZone(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TIMEZONE_LENGTH) return undefined;
  if (partsFormatterCache.has(trimmed)) return trimmed;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return trimmed;
  } catch {
    return undefined;
  }
}

export function formatZonedDate(date: Date, timeZone?: string): string {
  const parts = getZonedParts(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatZonedTime(date: Date, timeZone?: string): string {
  const parts = getZonedParts(date, timeZone);
  return `${parts.hour}:${parts.minute}`;
}

export function formatZonedIsoDateTime(date: Date, timeZone?: string): string {
  const parts = getZonedParts(date, timeZone);
  const offsetMinutes = Math.round(zonedOffsetMs(date, parts) / 60_000);
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMinutes = Math.abs(offsetMinutes);
  const offsetHours = String(Math.floor(absMinutes / 60)).padStart(2, "0");
  const offsetRemainder = String(absMinutes % 60).padStart(2, "0");
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${sign}${offsetHours}:${offsetRemainder}`;
}

export function getZonedWeekdayName(date: Date, timeZone?: string): string {
  return getWeekdayFormatter(timeZone).format(date);
}

export function startOfZonedDay(date: Date | string, timeZone?: string): Date {
  let year: number;
  let month: number;
  let day: number;

  if (typeof date === "string") {
    const match = date.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
    } else {
      const parsed = new Date(date);
      const parts = getZonedParts(parsed, timeZone);
      year = Number(parts.year);
      month = Number(parts.month);
      day = Number(parts.day);
    }
  } else {
    const parts = getZonedParts(date, timeZone);
    year = Number(parts.year);
    month = Number(parts.month);
    day = Number(parts.day);
  }

  const targetUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0);
  const initialDate = new Date(targetUtcMs);
  const offset1 = zonedOffsetMs(initialDate, getZonedParts(initialDate, timeZone));
  const firstGuess = new Date(targetUtcMs - offset1);
  const offset2 = zonedOffsetMs(firstGuess, getZonedParts(firstGuess, timeZone));
  return new Date(targetUtcMs - offset2);
}
