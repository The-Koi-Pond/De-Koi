import type { CSSProperties } from "react";
import type { TrackerCardColorConfig } from "../../../../engine/contracts/types/persona";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import { isRecord } from "../../../../engine/shared/value-readers";
import {
  DEFAULT_TRACKER_CARD_ACCENT,
  TRACKER_CARD_NEUTRAL_LIFT,
  TRACKER_CARD_NEUTRAL_MATERIAL,
  TRACKER_CARD_NEUTRAL_SURFACE_BOTTOM,
  TRACKER_CARD_NEUTRAL_SURFACE_TOP,
  getTrackerCardCssPaintValue,
  getTrackerCardSkinFinish,
  getTrackerCardSolidColor,
  type TrackerCardSkinFinish,
} from "../../../../shared/lib/tracker-card-colors";
import {
  getTrackerProfilePalette,
  type TrackerProfileColors,
  type TrackerProfilePalette,
} from "./tracker-profile-colors";
import { withTrackerProfileStyle } from "./tracker-profile-style-vars";

function parseObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord(raw) ? raw : null;
}

function readColorString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return getTrackerCardCssPaintValue(value) ?? undefined;
}

function readTrackerCardColors(value: unknown): TrackerCardColorConfig | string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (isRecord(value)) {
    return value as TrackerCardColorConfig;
  }
  return undefined;
}

export function getCharacterProfileColors(rawData: unknown): TrackerProfileColors | null {
  const parsed = parseObject(rawData);
  if (!parsed) return null;

  const nestedData = parseObject(parsed.data);
  const extensions =
    (nestedData && isRecord(nestedData.extensions) ? nestedData.extensions : null) ??
    (isRecord(parsed.extensions) ? parsed.extensions : null);
  if (!extensions) return null;

  const dialogueColor = readColorString(extensions.dialogueColor);
  const nameColor = readColorString(extensions.nameColor);
  const boxColor = readColorString(extensions.boxColor);
  const trackerCardColors = readTrackerCardColors(extensions.trackerCardColors);

  if (!dialogueColor && !nameColor && !boxColor && trackerCardColors === undefined) {
    return null;
  }

  return {
    ...(dialogueColor ? { dialogueColor } : {}),
    ...(nameColor ? { nameColor } : {}),
    ...(boxColor ? { boxColor } : {}),
    ...(trackerCardColors !== undefined ? { trackerCardColors } : {}),
  };
}

function getCharacterFallbackAccent(character: PresentCharacter): string {
  for (const stat of character.stats ?? []) {
    const solid = getTrackerCardSolidColor(stat.color);
    if (solid) return solid;
  }
  return DEFAULT_TRACKER_CARD_ACCENT;
}

function getCharacterAmbienceBackground(
  palette: TrackerProfilePalette,
  skinFinish: TrackerCardSkinFinish,
): string | undefined {
  if (palette.finish.materialBrightness !== 50) return undefined;

  const surfaceStrength = palette.hasSurfacePaint
    ? Math.max(0, Math.min(100, Math.round(palette.opacity.boxColorOpacity)))
    : 0;
  if (surfaceStrength <= 0) {
    return `linear-gradient(135deg, ${TRACKER_CARD_NEUTRAL_SURFACE_TOP}, ${TRACKER_CARD_NEUTRAL_MATERIAL} 52%, ${TRACKER_CARD_NEUTRAL_SURFACE_BOTTOM})`;
  }

  const surfaceMix = Math.min(36, Math.round((skinFinish.surfaceBoxMix * surfaceStrength) / 100));
  const backMix = Math.round(surfaceMix * 0.68);
  const surfacePaint = `color-mix(in srgb, ${palette.box} 88%, ${TRACKER_CARD_NEUTRAL_LIFT} 12%)`;
  return (
    `linear-gradient(135deg, ` +
    `color-mix(in srgb, ${TRACKER_CARD_NEUTRAL_SURFACE_TOP} ${100 - surfaceMix}%, ${surfacePaint} ${surfaceMix}%), ` +
    `color-mix(in srgb, ${TRACKER_CARD_NEUTRAL_SURFACE_BOTTOM} ${100 - backMix}%, ${surfacePaint} ${backMix}%))`
  );
}

export function getCharacterAmbienceStyle(
  character: PresentCharacter,
  profileColors?: TrackerProfileColors | null,
): CSSProperties {
  const palette = getTrackerProfilePalette(profileColors, getCharacterFallbackAccent(character));
  const skinFinish = getTrackerCardSkinFinish(palette.finish);
  const background = getCharacterAmbienceBackground(palette, skinFinish);
  return withTrackerProfileStyle(palette, background);
}
