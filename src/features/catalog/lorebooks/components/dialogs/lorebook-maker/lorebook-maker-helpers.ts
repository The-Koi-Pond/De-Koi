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
  const parsed = lorebookCategorySchema.safeParse(category);
  return parsed.success ? parsed.data : "world";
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
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as GeneratedLorebookPayload;
    }
  } catch {
    return null;
  }
  return null;
}

function extractFencedJson(text: string): string | null {
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return match?.[1]?.trim() || null;
}

export function parseGeneratedLorebookPayload(
  doneData: unknown,
  fallbackText: string,
): GeneratedLorebookPayload | null {
  const fromDone = parseJsonObject(doneData);
  if (fromDone) return fromDone;

  if (typeof doneData === "string") {
    const fencedDone = extractFencedJson(doneData);
    if (fencedDone) {
      const fromFencedDone = parseJsonObject(fencedDone);
      if (fromFencedDone) return fromFencedDone;
    }
  }

  const fencedFallback = extractFencedJson(fallbackText);
  if (fencedFallback) {
    const fromFence = parseJsonObject(fencedFallback);
    if (fromFence) return fromFence;
  }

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
