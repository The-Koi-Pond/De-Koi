import type { TrackerCardColorConfig } from "../../../../engine/contracts/types/persona";
import {
  DEFAULT_TRACKER_CARD_ACCENT,
  getTrackerCardFinish,
  getTrackerCardPaintEnabled,
  getTrackerCardPaintOpacity,
  getTrackerCardPortraitStageBackground,
  getTrackerCardStylePalette,
  normalizeTrackerCardColorMode,
  parseTrackerCardColorConfig,
  type TrackerCardPaintColors,
  type TrackerCardStylePalette,
} from "../../../../shared/lib/tracker-card-colors";

export interface TrackerProfileColors extends TrackerCardPaintColors {
  trackerCardColors?: TrackerCardColorConfig | string | null;
}

export type TrackerProfilePalette = TrackerCardStylePalette;

export function getTrackerProfilePalette(
  profileColors: TrackerProfileColors | null | undefined,
  fallbackAccent = DEFAULT_TRACKER_CARD_ACCENT,
): TrackerProfilePalette {
  const trackerCardColors = parseTrackerCardColorConfig(profileColors?.trackerCardColors);
  const mode = normalizeTrackerCardColorMode(trackerCardColors.mode);
  const finish = getTrackerCardFinish(trackerCardColors, mode);
  const enabled = getTrackerCardPaintEnabled(trackerCardColors);
  const opacity = getTrackerCardPaintOpacity(trackerCardColors);
  const portraitStageBackground = getTrackerCardPortraitStageBackground(trackerCardColors);

  if (mode === "default") {
    return getTrackerCardStylePalette({
      colors: null,
      enabled,
      finish,
      opacity,
      portraitStageBackground,
      fallbackAccent,
    });
  }

  if (mode === "custom") {
    return getTrackerCardStylePalette({
      colors: trackerCardColors,
      enabled,
      finish,
      opacity,
      portraitStageBackground,
      fallbackAccent,
    });
  }

  return getTrackerCardStylePalette({
    colors: profileColors,
    enabled,
    finish,
    opacity,
    portraitStageBackground,
    fallbackAccent,
  });
}
