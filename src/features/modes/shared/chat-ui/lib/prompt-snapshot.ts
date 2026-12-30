import type { GenerationPromptSnapshot, MessageExtra } from "../../../../../engine/contracts/types/chat";

function parseExtraRecord(extra: unknown): Record<string, unknown> | null {
  if (!extra) return null;
  if (typeof extra === "string") {
    try {
      const parsed = JSON.parse(extra) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : null;
}

function isSnapshotObject(value: unknown): value is GenerationPromptSnapshot {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function resolvePromptSnapshotFromExtra(
  extra: MessageExtra | Record<string, unknown> | string | null | undefined,
  activeSwipeIndex?: number | null,
): GenerationPromptSnapshot | null {
  const record = parseExtraRecord(extra);
  if (!record) return null;

  const bySwipe = record.generationPromptSnapshotsBySwipe;
  if (bySwipe && typeof bySwipe === "object" && !Array.isArray(bySwipe)) {
    const rawIndex = typeof activeSwipeIndex === "number" && Number.isFinite(activeSwipeIndex) ? activeSwipeIndex : 0;
    const clampedIndex = Math.max(0, Math.floor(rawIndex));
    const swipeSnapshot = (bySwipe as Record<string, unknown>)[String(clampedIndex)];
    if (isSnapshotObject(swipeSnapshot)) {
      return swipeSnapshot;
    }
  }

  return isSnapshotObject(record.generationPromptSnapshot) ? record.generationPromptSnapshot : null;
}
