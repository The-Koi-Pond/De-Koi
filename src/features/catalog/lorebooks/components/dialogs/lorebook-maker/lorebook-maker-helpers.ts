import {
  createLorebookEntrySchema,
  lorebookCategorySchema,
} from "../../../../../../engine/contracts/schemas/lorebook.schema";
import type { LorebookCategory } from "../../../../../../engine/contracts/types/lorebook";

export const NEW_LOREBOOK_TARGET = "__new__";
export const DEFAULT_ENTRY_COUNT = 10;
export const MIN_ENTRY_COUNT = 1;
export const MAX_ENTRY_COUNT = 200;

export interface GeneratedLorebookEntry {
  name?: string;
  content?: string;
  keys?: string[];
  secondary_keys?: string[];
  secondaryKeys?: string[];
  tag?: string;
  constant?: boolean;
  order?: number;
}

export interface GeneratedLorebookPayload {
  lorebook_name?: string;
  lorebook_description?: string;
  category?: string;
  entries?: GeneratedLorebookEntry[];
}

export interface BatchProgress {
  batch: number;
  totalBatches: number;
  entriesSoFar: number;
}

export function clampEntryCount(raw: string | number): number {
  const parsed = typeof raw === "number" ? raw : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed === 0) return DEFAULT_ENTRY_COUNT;
  return Math.max(MIN_ENTRY_COUNT, Math.min(MAX_ENTRY_COUNT, Math.trunc(parsed)));
}

export function normalizeLorebookCategory(category: unknown): LorebookCategory {
  const result = lorebookCategorySchema.safeParse(category);
  return result.success ? result.data : "world";
}

function parseJsonObject(value: unknown): GeneratedLorebookPayload | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as GeneratedLorebookPayload;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as GeneratedLorebookPayload) : null;
  } catch {
    return null;
  }
}

function parseFencedJsonObject(text: string): GeneratedLorebookPayload | null {
  if (!text) return null;
  const pattern = /```(?:json)?\s*([\s\S]*?)```/gi;
  let lastValid: GeneratedLorebookPayload | null = null;
  for (const match of text.matchAll(pattern)) {
    const candidate = parseJsonObject(match[1]);
    if (candidate) lastValid = candidate;
  }
  return lastValid;
}

export function parseGeneratedLorebookPayload(
  doneData: unknown,
  fallbackText: string,
): GeneratedLorebookPayload | null {
  const direct = parseJsonObject(doneData);
  if (direct) return direct;

  if (typeof doneData === "string") {
    const fencedDone = parseFencedJsonObject(doneData);
    if (fencedDone) return fencedDone;
  }

  const fencedFallback = parseFencedJsonObject(fallbackText);
  if (fencedFallback) return fencedFallback;

  return parseJsonObject(fallbackText);
}

export function buildValidatedLorebookEntry(lorebookId: string, entry: GeneratedLorebookEntry) {
  return createLorebookEntrySchema.parse({
    lorebookId,
    name: entry.name || "Untitled",
    content: entry.content ?? "",
    keys: entry.keys ?? [],
    secondaryKeys: entry.secondary_keys ?? entry.secondaryKeys ?? [],
    tag: entry.tag ?? "",
    constant: entry.constant ?? false,
    order: entry.order ?? 100,
  });
}
