import { systemClock } from "../core/clock";
import { createId } from "../core/ids";
import { isRecord, readString } from "../shared/value-readers";

export { isRecord, readString };

export type JsonRecord = Record<string, unknown>;

export function parseRecord(value: unknown): JsonRecord {
  if (isRecord(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

export function parseArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall back to comma-separated tokens below.
    }
    return trimmed
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  }
  return [];
}

export function stringArray(value: unknown): string[] {
  return parseArray(value)
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function readNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

export function readNonNegativeInteger(value: unknown, fallback = 0): number {
  const parsed = readNumber(value, Number.NaN);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function boolish(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
      return false;
    }
    if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") {
      return true;
    }
  }
  return fallback;
}

export function bySortOrder(
  a: { sortOrder?: unknown; order?: unknown; injectionOrder?: unknown; createdAt?: unknown },
  b: { sortOrder?: unknown; order?: unknown; injectionOrder?: unknown; createdAt?: unknown },
): number {
  const orderA = readNumber(a.sortOrder ?? a.order ?? a.injectionOrder, 0);
  const orderB = readNumber(b.sortOrder ?? b.order ?? b.injectionOrder, 0);
  if (orderA !== orderB) return orderA - orderB;
  return readString(a.createdAt).localeCompare(readString(b.createdAt));
}

export function oldestFirst<T extends { createdAt?: unknown }>(rows: readonly T[]): T[] {
  const copy = [...rows];
  if (copy.length > 1) {
    const firstCreatedAt = readString(copy[0]?.createdAt);
    const lastCreatedAt = readString(copy[copy.length - 1]?.createdAt);
    if (firstCreatedAt > lastCreatedAt) {
      copy.reverse();
    }
  }
  return copy.sort((a, b) => readString(a.createdAt).localeCompare(readString(b.createdAt)));
}

export function hiddenFromAi(message: { extra?: unknown }): boolean {
  const extra = parseRecord(message.extra);
  return boolish(extra.hiddenFromAI ?? extra.hiddenFromAi, false);
}

export function newId(prefix?: string): string {
  return createId(prefix);
}

export function nowIso(): string {
  return systemClock.nowIso();
}
