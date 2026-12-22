import type { CSSProperties } from "react";
import type { TrackerState } from "../../../../../engine/contracts/types/tracker-state";
import { parseTemperatureValue } from "../../../world-state/index";

export {
  getLocationPinColor,
  getTemperatureColor,
  getTemperatureGaugeDisplay,
  getTemperatureKeywordHint,
  getWeatherEmoji,
  getWorldDateDisplay,
  getWorldTimeDisplay,
  parseTemperatureValue,
} from "../../../world-state/index";

export const WORLD_GRID_BASE_CLASS = "grid-cols-[3rem_3.125rem_minmax(0,1fr)]";
export const WORLD_FREEFORM_DATE_GRID_BASE_CLASS = "grid-cols-[4.25rem_3.125rem_minmax(0,1fr)]";

const STANDARD_DASHBOARD_GRID = {
  balanced: "@min-[380px]:grid-cols-[3rem_3.125rem_minmax(0,1fr)_minmax(0,1fr)]",
  locationHeavy: "@min-[380px]:grid-cols-[3rem_3.125rem_minmax(0,0.85fr)_minmax(0,1.3fr)]",
  forecastHeavy: "@min-[380px]:grid-cols-[3rem_3.125rem_minmax(0,1.3fr)_minmax(0,0.85fr)]",
} as const;

const FREEFORM_DATE_DASHBOARD_GRID = {
  balanced: "@min-[380px]:grid-cols-[4.25rem_3.125rem_minmax(0,1fr)_minmax(0,1fr)]",
  locationHeavy: "@min-[380px]:grid-cols-[4.25rem_3.125rem_minmax(0,0.85fr)_minmax(0,1.3fr)]",
  forecastHeavy: "@min-[380px]:grid-cols-[4.25rem_3.125rem_minmax(0,1.3fr)_minmax(0,0.85fr)]",
} as const;

const GRID_WEIGHT_MARGIN = 12;

function measureTextDemand(text: string | null | undefined): number {
  const normalized = (text ?? "").trim();
  if (!normalized) return 0;

  let longestWord = 0;
  for (const word of normalized.split(/\s+/)) {
    if (word.length > longestWord) longestWord = word.length;
  }

  return normalized.length + longestWord * 0.6;
}

export function getWorldDashboardGridClass(
  weather: string | null | undefined,
  temperature: string | null | undefined,
  location: string | null | undefined,
  options?: { hasFreeformDate?: boolean },
): string {
  const palette = options?.hasFreeformDate ? FREEFORM_DATE_DASHBOARD_GRID : STANDARD_DASHBOARD_GRID;
  const forecastText = [weather, temperature]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");
  const forecastWeight = measureTextDemand(forecastText);
  const locationWeight = measureTextDemand(location);

  if (locationWeight >= forecastWeight + GRID_WEIGHT_MARGIN) {
    return palette.locationHeavy;
  }
  if (forecastWeight >= locationWeight + GRID_WEIGHT_MARGIN) {
    return palette.forecastHeavy;
  }
  return palette.balanced;
}

const RAIN_STORM_PATTERN =
  /\b(rain\w*|storm\w*|thunder\w*|lightning|downpour|drizzle|shower\w*|squall|tempest|monsoon)\b/i;
const SNOW_COLD_PATTERN = /\b(snow\w*|frost\w*|blizzard|sleet|hail|icy|ice|freez\w*|glacial)\b/i;
const FIRE_HOT_WEATHER_PATTERN = /\b(fire|ash\w*|sunny|hot|swelter\w*|scorch\w*|ember\w*|inferno|heatwave)\b/i;
const FIRE_HOT_LOCATION_PATTERN = /\b(desert\w*|volcan\w*|forge\w*|lava|dune\w*)\b/i;
const NIGHT_PATTERN = /\b(night\w*|midnight|dusk|moon\w*|evening|twilight|starlight)\b/i;
const NATURE_WATER_PATTERN =
  /\b(forest\w*|wood\w*|grove|jungle|garden\w*|park|meadow|valley|field\w*|lake|river|sea|ocean|pond|creek|bay|shore|beach|harbou?r|coast\w*|marsh|swamp|waterfall|spring|cove|lagoon|fjord|island|mountain\w*)\b/i;
const INDOOR_URBAN_PATTERN =
  /\b(room|hall|chamber|dungeon|cellar|basement|attic|library|study|bedroom|kitchen|office|lab\w*|cabin|hut|house|home|manor|lodge|tavern|inn|city|town|village|castle|palace|fortress|market|shop|street|alley|tower|temple|church|cathedral|guild|plaza|square|station|subway)\b/i;

const AMBIENCE_GRADIENTS = {
  rain: "linear-gradient(135deg, rgba(56, 102, 168, 0.18) 0%, rgba(30, 58, 112, 0.12) 55%, rgba(15, 23, 42, 0.08) 100%)",
  snow: "linear-gradient(135deg, rgba(125, 211, 252, 0.18) 0%, rgba(186, 230, 253, 0.12) 55%, rgba(56, 189, 248, 0.06) 100%)",
  fire: "linear-gradient(135deg, rgba(245, 158, 11, 0.18) 0%, rgba(234, 88, 12, 0.13) 55%, rgba(180, 83, 9, 0.06) 100%)",
  night: "linear-gradient(135deg, rgba(67, 56, 202, 0.2) 0%, rgba(49, 46, 129, 0.14) 55%, rgba(15, 23, 42, 0.1) 100%)",
  nature:
    "linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(13, 148, 136, 0.11) 55%, rgba(6, 78, 59, 0.05) 100%)",
  indoor:
    "linear-gradient(135deg, rgba(168, 132, 92, 0.15) 0%, rgba(120, 113, 108, 0.11) 55%, rgba(68, 64, 60, 0.06) 100%)",
  default:
    "linear-gradient(135deg, color-mix(in srgb, var(--primary) 12%, transparent) 0%, color-mix(in srgb, var(--accent) 10%, transparent) 58%, transparent 100%)",
} as const;

export function getWorldAmbienceStyle(state: TrackerState | null): CSSProperties {
  if (!state) {
    return { backgroundImage: AMBIENCE_GRADIENTS.default };
  }

  const weather = (state.weather ?? "").trim();
  const time = (state.time ?? "").trim();
  const location = (state.location ?? "").trim();
  const tempC = parseTemperatureValue(state.temperature);
  const hasFiniteTemp = tempC !== null && Number.isFinite(tempC);

  if (RAIN_STORM_PATTERN.test(weather)) {
    return { backgroundImage: AMBIENCE_GRADIENTS.rain };
  }
  if (SNOW_COLD_PATTERN.test(weather) || (hasFiniteTemp && tempC < 4)) {
    return { backgroundImage: AMBIENCE_GRADIENTS.snow };
  }
  if (
    FIRE_HOT_WEATHER_PATTERN.test(weather) ||
    (hasFiniteTemp && tempC > 32) ||
    FIRE_HOT_LOCATION_PATTERN.test(location)
  ) {
    return { backgroundImage: AMBIENCE_GRADIENTS.fire };
  }
  if (NIGHT_PATTERN.test(time) || NIGHT_PATTERN.test(weather)) {
    return { backgroundImage: AMBIENCE_GRADIENTS.night };
  }
  if (NATURE_WATER_PATTERN.test(location)) {
    return { backgroundImage: AMBIENCE_GRADIENTS.nature };
  }
  if (INDOOR_URBAN_PATTERN.test(location)) {
    return { backgroundImage: AMBIENCE_GRADIENTS.indoor };
  }

  return { backgroundImage: AMBIENCE_GRADIENTS.default };
}
