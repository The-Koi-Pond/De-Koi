import type { SpritePlacement, SpriteSide } from "../../../engine/contracts/types/chat";

export type SpritePlacementMap = Record<string, SpritePlacement>;

const MIN_X = 10;
const MAX_X = 90;
const MIN_Y = 46;
const MAX_Y = 98;

const SIDE_LAYOUTS: Record<SpriteSide | "center", readonly (readonly number[])[]> = {
  left: [[26], [22, 42], [18, 34, 50]],
  right: [[74], [58, 78], [50, 66, 82]],
  center: [[50], [35, 65], [25, 50, 75]],
};

export function clampSpritePlacement(placement: SpritePlacement): SpritePlacement {
  return {
    x: Math.min(MAX_X, Math.max(MIN_X, placement.x)),
    y: Math.min(MAX_Y, Math.max(MIN_Y, placement.y)),
  };
}

export function normalizeSpritePlacements(raw: unknown): SpritePlacementMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const normalized: SpritePlacementMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const candidate = value as { x?: unknown; y?: unknown };
    if (
      typeof candidate.x !== "number" ||
      !Number.isFinite(candidate.x) ||
      typeof candidate.y !== "number" ||
      !Number.isFinite(candidate.y)
    ) {
      continue;
    }
    normalized[key] = clampSpritePlacement({ x: candidate.x, y: candidate.y });
  }

  return normalized;
}

export function mirrorSpritePlacements(placements: SpritePlacementMap): SpritePlacementMap {
  const mirrored: SpritePlacementMap = {};
  for (const [key, placement] of Object.entries(placements)) {
    mirrored[key] = clampSpritePlacement({
      x: 100 - placement.x,
      y: placement.y,
    });
  }
  return mirrored;
}

export function getDefaultSpritePlacement(index: number, total: number, side: SpriteSide | "center"): SpritePlacement {
  const clampedCount = Math.max(1, Math.min(3, Math.floor(total)));
  const row = SIDE_LAYOUTS[side][clampedCount - 1];
  const fallbackX = side === "left" ? 26 + index * 16 : 74 - index * 16;
  const x = row?.[index] ?? fallbackX;
  const yOffsets = total >= 3 ? [98, 96, 94] : total === 2 ? [98, 96] : [98];
  const y = yOffsets[index] ?? 98;

  return clampSpritePlacement({ x, y });
}
