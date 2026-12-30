export const DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH = 5;
export const MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH = 200;

const MAX_CUSTOM_AGENT_ACTIVATION_KEYWORDS = 100;

export function normalizeCustomAgentActivationKeywords(value: unknown): string[] {
  let rawItems: string[];
  if (typeof value === "string") {
    rawItems = value.split(/\r?\n|,/);
  } else if (Array.isArray(value)) {
    rawItems = value.filter((item): item is string => typeof item === "string");
  } else {
    return [];
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of rawItems) {
    const trimmed = item.trim();
    if (!trimmed) continue;

    const dedupeKey = trimmed.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    seen.add(dedupeKey);
    normalized.push(trimmed);
    if (normalized.length >= MAX_CUSTOM_AGENT_ACTIVATION_KEYWORDS) {
      break;
    }
  }

  return normalized;
}

export function normalizeCustomAgentActivationScanDepth(value: unknown): number {
  let parsed: number;
  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH;
    }
    parsed = Number(trimmed);
  } else {
    return DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH;
  }

  if (!Number.isFinite(parsed)) {
    return DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH;
  }

  return Math.min(MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH, Math.max(1, Math.floor(parsed)));
}
