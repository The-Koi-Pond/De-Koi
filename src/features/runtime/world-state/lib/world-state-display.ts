import type { WorldTemperatureUnit } from "../types";

interface WorldDateDisplay {
  kind: "empty" | "calendar" | "freeform";
  month: string;
  day: string;
  year: string | null;
  raw: string;
  main: string;
  detail: string | null;
}

interface WorldTimeDisplay {
  main: string;
  suffix: string | null;
  raw: string;
  hour: number | null;
  minute: number | null;
}

interface TemperatureGaugeDisplay {
  color: string;
  label: string;
  percent: number;
}

const MONTH_ABBRS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

const MONTH_INDEX_BY_PREFIX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const MONTH_NAME_SOURCE =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

const ISO_DATE_PATTERN = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/;
const NUMERIC_DATE_PATTERN = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/;
const MONTH_FIRST_DATE_PATTERN = new RegExp(
  `\\b(${MONTH_NAME_SOURCE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{2,4}))?\\b`,
  "i",
);
const DAY_FIRST_DATE_PATTERN = new RegExp(
  `\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${MONTH_NAME_SOURCE})\\.?(?:\\s*,?\\s*(\\d{2,4}))?\\b`,
  "i",
);

const MERIDIEM_TIME_PATTERN = /\b(\d{1,2})(?:[:.h](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i;
const CLOCK_24_TIME_PATTERN = /\b(\d{1,2})[:.h](\d{2})\b/i;

const TIME_KEYWORD_HOURS: ReadonlyArray<[RegExp, number]> = [
  [/\bmidnight\b/i, 0],
  [/\b(dawn|sunrise|daybreak)\b/i, 6],
  [/\bmorning\b/i, 9],
  [/\b(noon|midday)\b/i, 12],
  [/\bafternoon\b/i, 15],
  [/\b(dusk|sunset|evening|twilight)\b/i, 18],
  [/\bnight\b/i, 22],
];

const WEATHER_EMOJI_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\b(thunder\w*|lightning|storm\w*|tempest|squall|hurricane|typhoon|tornado)\b/i, "⛈️"],
  [/\b(blizzard|sleet|hail|snowstorm|heavy\s+snow|flurries)\b/i, "🌨️"],
  [/\b(sunshower|drizzle|light\s+rain|sprinkle|scattered\s+showers?)\b/i, "🌦️"],
  [/\b(rain\w*|downpour|shower\w*|monsoon|pouring)\b/i, "🌧️"],
  [/\b(icy|ice|freezing\s+rain|glacial|black\s+ice)\b/i, "🧊"],
  [/\b(snow\w*|frost\w*|wintry)\b/i, "❄️"],
  [/\b(fog\w*|mist\w*|haze|hazy|smog|murky)\b/i, "🌫️"],
  [/\b(sandstorm|dust\w*|arid|desert|drought)\b/i, "🏜️"],
  [/\b(ash\w*|volcan\w*|cinder\w*)\b/i, "🌋"],
  [/\b(fire|wildfire|smoke|smoky|ember\w*|inferno)\b/i, "🔥"],
  [/\b(wind\w*|gale\w*|breez\w*|gust\w*|blustery)\b/i, "💨"],
  [/\b(blossom\w*|petal\w*|spring|pollen)\b/i, "🌸"],
  [/\b(star\w*|aurora|night|moon\w*|cosmic|eclipse)\b/i, "🌌"],
  [/\b(cloud\w*|overcast|grey|gray|gloomy|dull)\b/i, "☁️"],
  [/\b(sun\w*|clear|bright|fair|golden|blue\s+sk\w*)\b/i, "☀️"],
  [/\b(scorch\w*|swelter\w*|heatwave|boiling|muggy|humid|hot)\b/i, "🥵"],
  [/\b(freez\w*|frigid|bitter|chilly|cold)\b/i, "🥶"],
];

const TEMPERATURE_KEYWORD_RULES: ReadonlyArray<[RegExp, number]> = [
  [/\b(freez\w*|frigid|subzero|arctic|bitter|icy|frostbite)\b/i, -10],
  [/\b(cold|chilly|frosty|crisp|nippy|wintry)\b/i, 2],
  [/\b(cool|brisk|fresh)\b/i, 12],
  [/\b(mild|moderate|temperate|pleasant|comfortable|room\s+temp\w*)\b/i, 20],
  [/\b(warm|balmy|humid|muggy|toasty)\b/i, 28],
  [/\b(hot|scorch\w*|swelter\w*|boiling|searing|blister\w*|torrid|heatwave)\b/i, 38],
];

const WATER_LOCATION_PATTERN =
  /\b(water|ocean|sea|lake|river|stream|creek|pond|bay|harbou?r|port|dock|pier|beach|coast\w*|shore|island|cove|lagoon|fjord|ship|boat|vessel|marsh|swamp|waterfall|canal|bridge|pool)\b/i;
const MOUNTAIN_CAVE_LOCATION_PATTERN =
  /\b(mountain\w*|peak|cliff|ridge|crag|volcan\w*|cave|cavern|mine|tunnel|canyon|gorge|ravine|summit|pass|underground|dungeon|crypt|catacomb\w*|ruin\w*)\b/i;
const CITY_INN_LOCATION_PATTERN =
  /\b(city|town|village|capital|metropolis|district|street|alley|plaza|square|market|shop|store|tavern|inn|pub|bar|castle|palace|fortress|citadel|keep|tower|temple|church|cathedral|guild|station|academy|school|hospital|hotel|club|cafe|restaurant)\b/i;
const ROOM_INTERIOR_LOCATION_PATTERN =
  /\b(room|chamber|hall|corridor|hallway|bedroom|kitchen|library|study|office|lab(?:oratory)?|cellar|basement|attic|cabin|hut|house|home|apartment|manor|mansion|lodge|cottage|tent|interior|indoors|loft|parlor|salon|dorm|suite|cell|ward|vault)\b/i;

function makeCalendarDateDisplay(
  monthIndex: number,
  dayNumber: number,
  yearText: string | null,
  raw: string,
): WorldDateDisplay | null {
  if (monthIndex < 0 || monthIndex > 11 || dayNumber < 1 || dayNumber > 31) {
    return null;
  }
  const month = MONTH_ABBRS[monthIndex]!;
  const day = String(dayNumber);
  const year = yearText ? yearText.trim() : null;
  return {
    kind: "calendar",
    month,
    day,
    year,
    raw,
    main: `${month} ${day}`,
    detail: year,
  };
}

function monthIndexFromName(name: string): number {
  const prefix = name.slice(0, 3).toLowerCase();
  return MONTH_INDEX_BY_PREFIX[prefix] ?? -1;
}

export function getWorldDateDisplay(date: string | null | undefined): WorldDateDisplay {
  const raw = (date ?? "").trim();
  if (!raw) {
    return {
      kind: "empty",
      month: "---",
      day: "--",
      year: null,
      raw: "",
      main: "--",
      detail: null,
    };
  }

  const isoMatch = raw.match(ISO_DATE_PATTERN);
  if (isoMatch) {
    const calendar = makeCalendarDateDisplay(Number(isoMatch[2]) - 1, Number(isoMatch[3]), isoMatch[1] ?? null, raw);
    if (calendar) return calendar;
  }

  const monthFirstMatch = raw.match(MONTH_FIRST_DATE_PATTERN);
  if (monthFirstMatch) {
    const monthIndex = monthIndexFromName(monthFirstMatch[1]!);
    const calendar = makeCalendarDateDisplay(monthIndex, Number(monthFirstMatch[2]), monthFirstMatch[3] ?? null, raw);
    if (calendar) return calendar;
  }

  const dayFirstMatch = raw.match(DAY_FIRST_DATE_PATTERN);
  if (dayFirstMatch) {
    const monthIndex = monthIndexFromName(dayFirstMatch[2]!);
    const calendar = makeCalendarDateDisplay(monthIndex, Number(dayFirstMatch[1]), dayFirstMatch[3] ?? null, raw);
    if (calendar) return calendar;
  }

  const numericMatch = raw.match(NUMERIC_DATE_PATTERN);
  if (numericMatch) {
    const first = Number(numericMatch[1]);
    const second = Number(numericMatch[2]);
    const yearText = numericMatch[3] ?? null;
    const calendar =
      first > 12
        ? makeCalendarDateDisplay(second - 1, first, yearText, raw)
        : makeCalendarDateDisplay(first - 1, second, yearText, raw);
    if (calendar) return calendar;
  }

  const fallbackDayMatch = raw.match(/\b(\d{1,2})\b/);
  const fallbackDay = fallbackDayMatch?.[1] ?? raw.slice(0, 3).toUpperCase();
  const fallbackMonth = raw.slice(0, 3).toUpperCase();

  let main = raw;
  let detail: string | null = null;

  const ofMatch = raw.match(/^(.+?)\s+of\s+(.+)$/i);
  if (ofMatch) {
    main = ofMatch[1]!.trim();
    detail = ofMatch[2]!.trim() || null;
  } else if (raw.includes(",")) {
    const commaIndex = raw.indexOf(",");
    const left = raw.slice(0, commaIndex).trim();
    const right = raw.slice(commaIndex + 1).trim();
    if (left) {
      main = left;
      detail = right || null;
    }
  } else {
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length > 2) {
      main = words.slice(0, 2).join(" ");
      detail = words.slice(2).join(" ");
    }
  }

  return {
    kind: "freeform",
    month: fallbackMonth,
    day: fallbackDay,
    year: null,
    raw,
    main,
    detail,
  };
}

export function getWorldTimeDisplay(time: string | null | undefined): WorldTimeDisplay {
  const raw = (time ?? "").trim();
  if (!raw) {
    return {
      main: "--:--",
      suffix: null,
      raw: "",
      hour: null,
      minute: null,
    };
  }

  const meridiemMatch = raw.match(MERIDIEM_TIME_PATTERN);
  if (meridiemMatch) {
    const hour12 = Number(meridiemMatch[1]);
    const minute = meridiemMatch[2] !== undefined ? Number(meridiemMatch[2]) : 0;
    if (hour12 >= 1 && hour12 <= 12 && minute >= 0 && minute <= 59) {
      const isPm = meridiemMatch[3]!.toLowerCase().startsWith("p");
      const hour24 = (hour12 % 12) + (isPm ? 12 : 0);
      return {
        main: `${hour12}:${String(minute).padStart(2, "0")}`,
        suffix: isPm ? "PM" : "AM",
        raw,
        hour: hour24,
        minute,
      };
    }
  }

  const clock24Match = raw.match(CLOCK_24_TIME_PATTERN);
  if (clock24Match) {
    const hour = Number(clock24Match[1]);
    const minute = Number(clock24Match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return {
        main: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
        suffix: null,
        raw,
        hour,
        minute,
      };
    }
  }

  for (const [pattern, hour] of TIME_KEYWORD_HOURS) {
    if (pattern.test(raw)) {
      return {
        main: raw,
        suffix: null,
        raw,
        hour,
        minute: 0,
      };
    }
  }

  return {
    main: raw,
    suffix: null,
    raw,
    hour: null,
    minute: null,
  };
}

export function getWeatherEmoji(weather: string | null | undefined): string {
  const raw = (weather ?? "").trim();
  if (!raw) return "🌤️";
  for (const [pattern, emoji] of WEATHER_EMOJI_RULES) {
    if (pattern.test(raw)) return emoji;
  }
  return "🌤️";
}

export function parseTemperatureValue(temperature: string | null | undefined): number | null {
  const raw = (temperature ?? "").trim().replace(/\u2212/g, "-");
  if (!raw) return null;

  const match = raw.match(/([+-]?\d+(?:\.\d+)?)\s*(?:°\s*|deg(?:rees?)?\s*)?(f(?:ahrenheit)?|c(?:elsius)?)?\b/i);
  if (!match) return null;

  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return null;

  const unitToken = (match[2] ?? "").toLowerCase();
  const isFahrenheit = unitToken.startsWith("f") || /\bfahrenheit\b|°\s*f\b/i.test(raw);
  if (isFahrenheit) {
    return Math.round(((numeric - 32) * 5) / 9);
  }
  return Math.round(numeric);
}

export function getTemperatureKeywordHint(temperature: string | null | undefined): number | null {
  const raw = (temperature ?? "").trim();
  if (!raw) return null;
  for (const [pattern, estimate] of TEMPERATURE_KEYWORD_RULES) {
    if (pattern.test(raw)) return estimate;
  }
  return null;
}

export function getTemperatureColor(temperature: string | null | undefined): string {
  const tempC = parseTemperatureValue(temperature) ?? getTemperatureKeywordHint(temperature);
  if (tempC === null) return "text-rose-400/50";
  if (tempC <= 0) return "text-blue-400";
  if (tempC <= 12) return "text-sky-400";
  if (tempC <= 26) return "text-amber-400";
  return "text-red-400";
}

export function getTemperatureGaugeDisplay(
  temperature: string | null | undefined,
  unit: WorldTemperatureUnit = "celsius",
): TemperatureGaugeDisplay {
  const raw = (temperature ?? "").trim();
  const parsedC = parseTemperatureValue(raw);
  const effectiveC = parsedC ?? getTemperatureKeywordHint(raw);

  const percent = effectiveC === null ? 42 : Math.round(Math.max(8, Math.min(96, 8 + ((effectiveC + 12) / 54) * 88)));

  let color = "#94a3b8";
  if (effectiveC !== null) {
    if (effectiveC <= 0) color = "#60a5fa";
    else if (effectiveC <= 12) color = "#38bdf8";
    else if (effectiveC <= 26) color = "#fbbf24";
    else color = "#f87171";
  }

  let label: string;
  if (parsedC !== null) {
    if (unit === "fahrenheit") {
      const displayValue = Math.round((parsedC * 9) / 5 + 32);
      label = `${displayValue}°F`;
    } else {
      label = `${parsedC}°C`;
    }
  } else {
    label = raw || "--";
  }

  return { color, label, percent };
}

export function getLocationPinColor(location: string | null | undefined): string {
  const raw = (location ?? "").trim();
  if (!raw) return "text-emerald-400";
  if (WATER_LOCATION_PATTERN.test(raw)) return "text-blue-400";
  if (MOUNTAIN_CAVE_LOCATION_PATTERN.test(raw)) return "text-amber-700";
  if (CITY_INN_LOCATION_PATTERN.test(raw)) return "text-purple-400";
  if (ROOM_INTERIOR_LOCATION_PATTERN.test(raw)) return "text-amber-300";
  return "text-emerald-400";
}
