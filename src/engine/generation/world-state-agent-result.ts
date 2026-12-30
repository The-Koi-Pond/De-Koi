import { isRecord, parseRecord, readString } from "./runtime-records";

const WORLD_STATE_FIELDS = ["date", "time", "location", "weather", "temperature"] as const;
type WorldStateField = (typeof WORLD_STATE_FIELDS)[number];
const STABILIZED_EXPLICIT_FIELDS = ["date", "time", "temperature"] as const;

export type WorldStateAgentPatch = {
  date?: string | null;
  time?: string | null;
  location?: string | null;
  weather?: string | null;
  temperature?: string | null;
};

export interface WorldStateAgentPatchOptions {
  allowFreeform?: boolean;
  sourceText?: string | null;
  previousWorldState?: Partial<Record<WorldStateField, unknown>> | null;
}

const TEMPERATURE_REGEX =
  /(?:^|[^\w])(-?\d+(?:\.\d+)?\s*(?:°\s*[CFK](?![A-Za-z])|[°º]\s*(?![A-Za-z])|\bdegrees?(?:\s*(?:celsius|fahrenheit|centigrade|kelvin|c|f))?\b|(?<=\d)\s*[CF]\b))/i;

const WEEKDAY_PATTERN = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";
const MONTH_PATTERN =
  "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sep\\.?|Sept\\.?|Oct\\.?|Nov\\.?|Dec\\.?)";

const EXPLICIT_DATE_PATTERNS: RegExp[] = [
  new RegExp(`\\b${MONTH_PATTERN}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{2,4})?\\b`, "i"),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_PATTERN}(?:,?\\s*\\d{2,4})?\\b`, "i"),
  /\b\d{4}-\d{1,2}-\d{1,2}\b/,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/,
  /\bDay\s+\d+\b/i,
  new RegExp(`\\b${WEEKDAY_PATTERN}\\b`, "i"),
];

const EXPLICIT_TIME_PATTERNS: RegExp[] = [
  /\b\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?\b/i,
  /\b\d{1,2}\s*[ap]\.?m\.?\b/i,
  /\b\d{1,2}\s+o['’]?clock\b/i,
  /\b(?:early\s+morning|late\s+morning|early\s+afternoon|late\s+afternoon|late\s+night|midnight|midday|sunrise|sunset|twilight|morning|afternoon|evening|night|dawn|dusk|noon)\b/i,
];

const WEATHER_REGEX =
  /\b(?:partly\s+cloudy|mostly\s+cloudy|light\s+rain|heavy\s+rain|thunderstorms?|rainy|raining|rain|drizzling|drizzle|stormy|storm|snowy|snowing|snow|blizzard|overcast|cloudy|clouds|sunny|sunshine|clear(?:\s+skies?)?|foggy|fog|misty|mist|hazy|haze|windy|breezy|gale|humid|muggy|sleet|hail|showers|thunder|lightning|freezing|frosty|chilly|crisp|mild|warm|hot|sweltering|cold)\b/i;

const FREEFORM_HEADER_REGEX = /^(?:world[\s_-]*state|game[\s_-]*state[\s_-]*update)\s*:\s*/i;

const LABELED_FIELD_REGEX = /^(date|time|location|place|weather|temperature|temp)\s*:\s*(.+)$/i;

function normalizeScalarField(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function extractStructuredFieldsFromRecord(record: Record<string, unknown>): WorldStateAgentPatch | null {
  const nestedCandidates = [record.worldState, record.world_state, record.state]
    .map((candidate) => parseRecord(candidate))
    .filter((candidate) => Object.keys(candidate).length > 0);

  const patch: WorldStateAgentPatch = {};
  let found = false;

  for (const source of [...nestedCandidates, record]) {
    for (const field of WORLD_STATE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(source, field)) {
        patch[field] = normalizeScalarField(source[field]);
        found = true;
      }
    }
  }

  return found ? patch : null;
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?([\s\S]*?)\r?\n?```$/);
  return fenced ? (fenced[1] ?? "").trim() : trimmed;
}

function tryExtractEmbeddedJsonPatch(text: string): WorldStateAgentPatch | null {
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(firstBrace, lastBrace + 1));
    if (!isRecord(parsed)) return null;
    return extractStructuredFieldsFromRecord(parsed);
  } catch {
    return null;
  }
}

function extractExplicitTemperature(text: string): string | null {
  const match = text.match(TEMPERATURE_REGEX);
  return match?.[1]?.trim() || null;
}

function extractExplicitDate(text: string): string | null {
  for (const pattern of EXPLICIT_DATE_PATTERNS) {
    const match = text.match(pattern);
    if (match?.[0]?.trim()) return match[0].trim();
  }
  return null;
}

function extractExplicitTime(text: string): string | null {
  for (const pattern of EXPLICIT_TIME_PATTERNS) {
    const match = text.match(pattern);
    if (match?.[0]?.trim()) return match[0].trim();
  }
  return null;
}

function extractExplicitFieldFromSource(
  field: (typeof STABILIZED_EXPLICIT_FIELDS)[number],
  sourceText: string,
): string | null {
  if (field === "date") return extractExplicitDate(sourceText);
  if (field === "time") return extractExplicitTime(sourceText);
  return extractExplicitTemperature(sourceText);
}

function parseFreeformWorldState(rawText: string): WorldStateAgentPatch | null {
  const unfenced = stripMarkdownFences(rawText);
  if (!unfenced) return null;

  const embedded = tryExtractEmbeddedJsonPatch(unfenced);
  if (embedded) return embedded;

  const cleaned = unfenced
    .split(/\r?\n/)
    .map((line) => line.trim().replace(FREEFORM_HEADER_REGEX, "").trim())
    .filter((line) => line.length > 0)
    .join(" — ");

  if (!cleaned) return null;

  const parts = cleaned
    .split(/\s+[-–—]\s+|\s*[–—|]\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length === 0) return null;

  const patch: WorldStateAgentPatch = {};
  let found = false;

  for (const part of parts) {
    const labeled = part.match(LABELED_FIELD_REGEX);
    if (labeled) {
      const rawKey = labeled[1]!.toLowerCase();
      const value = normalizeScalarField(labeled[2]);
      const field: WorldStateField =
        rawKey === "temp" ? "temperature" : rawKey === "place" ? "location" : (rawKey as WorldStateField);
      if (value) {
        patch[field] = value;
        found = true;
      }
      continue;
    }

    if (!patch.temperature && extractExplicitTemperature(part)) {
      patch.temperature = part;
      found = true;
      continue;
    }
    if (!patch.date && extractExplicitDate(part)) {
      patch.date = part;
      found = true;
      continue;
    }
    if (!patch.time && extractExplicitTime(part)) {
      patch.time = part;
      found = true;
      continue;
    }
    if (!patch.weather && WEATHER_REGEX.test(part)) {
      patch.weather = part;
      found = true;
      continue;
    }
    if (!patch.location) {
      patch.location = part;
      found = true;
    }
  }

  return found ? patch : null;
}

function freeformCandidateText(data: unknown): string {
  if (typeof data === "string") return data;
  if (!isRecord(data)) return "";
  for (const key of ["text", "summary", "value", "content", "result"] as const) {
    const value = readString(data[key]).trim();
    if (value) return value;
  }
  return "";
}

function matchesNormalized(candidate: string, reference: string): boolean {
  const normCandidate = candidate.trim().toLowerCase().replace(/\s+/g, " ");
  const normReference = reference.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normCandidate || !normReference) return false;
  return (
    normCandidate === normReference || normCandidate.includes(normReference) || normReference.includes(normCandidate)
  );
}

export function worldStatePatchFromAgentData(
  data: unknown,
  options: WorldStateAgentPatchOptions = {},
): WorldStateAgentPatch | null {
  let patch: WorldStateAgentPatch | null = null;

  if (isRecord(data)) {
    patch = extractStructuredFieldsFromRecord(data);
  } else if (typeof data === "string") {
    const trimmed = data.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) {
          patch = extractStructuredFieldsFromRecord(parsed);
        }
      } catch {
        // Fall through to freeform parsing when allowed.
      }
    }
  }

  if (!patch && options.allowFreeform !== false) {
    const candidateText = freeformCandidateText(data);
    if (candidateText) {
      patch = parseFreeformWorldState(candidateText);
    }
  }

  if (!patch) return null;

  const previous = options.previousWorldState ?? null;
  const sourceText = readString(options.sourceText).trim();

  for (const field of STABILIZED_EXPLICIT_FIELDS) {
    const prevValue = normalizeScalarField(previous?.[field]);
    const currentValue = normalizeScalarField(patch[field]);
    if (sourceText) {
      const explicitInSource = extractExplicitFieldFromSource(field, sourceText);
      if (explicitInSource) {
        if (!currentValue || !matchesNormalized(currentValue, explicitInSource)) {
          patch[field] = explicitInSource;
        }
      } else if (prevValue) {
        patch[field] = prevValue;
      }
    }
  }

  for (const field of WORLD_STATE_FIELDS) {
    const currentValue = normalizeScalarField(patch[field]);
    const prevValue = normalizeScalarField(previous?.[field]);
    if (!currentValue && prevValue) {
      patch[field] = prevValue;
    } else if (Object.prototype.hasOwnProperty.call(patch, field) && !currentValue) {
      patch[field] = null;
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}
