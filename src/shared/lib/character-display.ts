export interface CharacterDisplayInfo {
  name: string;
  comment?: string | null;
}

export type CharacterLookupAliasKind = "fullTitle" | "explicitAlias" | "parenthetical" | "titleLead";

export interface CharacterLookupAliasCandidate {
  kind: CharacterLookupAliasKind;
  text: string;
}

const MAX_ALIAS_LENGTH = 96;
const EXPLICIT_ALIAS_RE =
  /(?:^|[\s([,;:-])(?:a\.k\.a\.|aka|also\s+known\s+as|aliases?|nicknames?)(?:\s*[:=-]\s*|\s+)([^\n\r)\]]+)/gi;
const PARENTHETICAL_RE = /\[([^\]]+)\]|\(([^)]+)\)/g;

function cleanCandidateText(value: string): string | null {
  const cleaned = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'\u201c\u201d\u2018\u2019:;\-,.\s]+|["'\u201c\u201d\u2018\u2019:;\-,.\s]+$/g, "")
    .trim();

  if (!cleaned || cleaned.length > MAX_ALIAS_LENGTH) return null;
  return cleaned;
}

function normalizeForComparison(value: string): string {
  return value.trim().toLowerCase();
}

export function parseCharacterDisplayData(
  raw: { data?: unknown; comment?: string | null } | null | undefined,
): CharacterDisplayInfo {
  let parsedData: Record<string, unknown> | null = null;
  const rawData = raw?.data;

  if (typeof rawData === "string") {
    try {
      const parsed: unknown = JSON.parse(rawData);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsedData = parsed as Record<string, unknown>;
      }
    } catch {
      parsedData = null;
    }
  } else if (rawData && typeof rawData === "object" && !Array.isArray(rawData)) {
    parsedData = rawData as Record<string, unknown>;
  }

  const rawName = typeof parsedData?.name === "string" ? parsedData.name.trim() : "";
  const rawComment = typeof raw?.comment === "string" ? raw.comment.trim() : "";

  return {
    name: rawName || "Unknown",
    comment: rawComment || null,
  };
}

export function getCharacterTitle(character: CharacterDisplayInfo | null | undefined): string | null {
  const comment = typeof character?.comment === "string" ? character.comment.trim() : "";
  if (!comment) return null;

  const name = typeof character?.name === "string" ? character.name.trim() : "";
  if (name && normalizeForComparison(comment) === normalizeForComparison(name)) {
    return null;
  }

  return comment;
}

export function getCharacterLookupAliasCandidates(
  character: CharacterDisplayInfo | null | undefined,
): CharacterLookupAliasCandidate[] {
  if (!character) return [];

  const nameNormalized = normalizeForComparison(character.name ?? "");
  const title = getCharacterTitle(character);
  const sources = [title, character.name].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  const results: CharacterLookupAliasCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (kind: CharacterLookupAliasKind, rawText: string) => {
    const cleaned = cleanCandidateText(rawText);
    if (!cleaned) return;
    const key = normalizeForComparison(cleaned);
    if (!key || key === nameNormalized) return;
    const dedupeKey = `${kind}:${key}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    results.push({ kind, text: cleaned });
  };

  if (title) {
    pushCandidate("fullTitle", title);
  }

  for (const source of sources) {
    EXPLICIT_ALIAS_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = EXPLICIT_ALIAS_RE.exec(source)) !== null) {
      const captured = match[1] ?? "";
      for (const part of captured.split(/[|/;\r\n]+/)) {
        pushCandidate("explicitAlias", part);
      }
    }
  }

  for (const source of sources) {
    PARENTHETICAL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PARENTHETICAL_RE.exec(source)) !== null) {
      const inner = (match[1] ?? match[2] ?? "").trim();
      if (!inner) continue;
      pushCandidate("parenthetical", inner);
    }
  }

  if (title) {
    const firstLine = title.split(/\r?\n/, 1)[0] ?? "";
    const leadMatch = /^(.+?)(?:\s+-\s+|\s*[–—]\s*)/.exec(firstLine);
    const lead = leadMatch?.[1]?.trim() ?? "";
    if (lead && normalizeForComparison(lead) !== normalizeForComparison(title)) {
      pushCandidate("titleLead", lead);
    }
  }

  return results;
}
