import { isRecord } from "../value-readers";

export type TrackerStateTextField = "date" | "time" | "location" | "weather" | "temperature";

const TRACKER_STATE_TEXT_FIELDS: readonly TrackerStateTextField[] = [
  "date",
  "time",
  "location",
  "weather",
  "temperature",
];

const PRIORITY_OBJECT_KEYS = [
  "name",
  "label",
  "title",
  "value",
  "text",
  "description",
  "summary",
  "current",
  "location",
  "weather",
  "temperature",
  "date",
  "time",
  "timeOfDay",
  "condition",
  "type",
] as const;

function coerceScalar(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  return null;
}

function coerceValueToText(value: unknown, seen: WeakSet<object>): string | null {
  if (value === null || value === undefined) return null;

  const scalar = coerceScalar(value);
  if (scalar !== null) return scalar;

  if (typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    const parts = value
      .map((item) => coerceValueToText(item, seen))
      .filter((item): item is string => item !== null && item.length > 0);
    return parts.length > 0 ? parts.join(", ") : null;
  }

  if (isRecord(value)) {
    for (const key of PRIORITY_OBJECT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const text = coerceValueToText(value[key], seen);
      if (text !== null) return text;
    }

    const pairs: string[] = [];
    for (const [key, entryValue] of Object.entries(value)) {
      const text = coerceScalar(entryValue);
      if (text !== null) {
        pairs.push(`${key}: ${text}`);
        if (pairs.length >= 3) break;
      }
    }
    return pairs.length > 0 ? pairs.join(", ") : null;
  }

  return null;
}

export function coerceTrackerStateTextFields(
  fields: Partial<Record<TrackerStateTextField, unknown>>,
): Partial<Record<TrackerStateTextField, string | null>> {
  const result: Partial<Record<TrackerStateTextField, string | null>> = {};

  for (const field of TRACKER_STATE_TEXT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(fields, field)) continue;
    result[field] = coerceValueToText(fields[field], new WeakSet<object>());
  }

  return result;
}
