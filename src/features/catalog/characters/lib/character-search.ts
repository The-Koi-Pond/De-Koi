export type CharacterSearchData = {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  tags?: unknown;
};

type CharacterScopedSearchField = "name" | "title" | "tag" | "description" | "personality";

export interface CharacterScopedSearchTerm {
  field: CharacterScopedSearchField;
  value: string;
}

export interface CharacterSearchQuery {
  text: string;
  terms: string[];
  excludedTags: string[];
  scopedTerms: CharacterScopedSearchTerm[];
}

const NEGATED_TAG_RE = /(?<=^|\s)[!-](?:tag:|#)(?:"([^"]*)"|'([^']*)'|(\S+))/gi;
const SCOPED_TERM_RE =
  /(?<=^|\s)(name|title|comment|tag|tags|description|desc|personality):(?:"([^"]*)"|'([^']*)'|(\S+))/gi;

function normalizeScopedField(rawField: string): CharacterScopedSearchField {
  switch (rawField.toLowerCase()) {
    case "comment":
    case "title":
      return "title";
    case "tags":
    case "tag":
      return "tag";
    case "desc":
    case "description":
      return "description";
    case "personality":
      return "personality";
    default:
      return "name";
  }
}

function readLowerText(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function parseCharacterSearchQuery(raw: string): CharacterSearchQuery {
  const excludedTags: string[] = [];
  const excludedSeen = new Set<string>();
  const scopedTerms: CharacterScopedSearchTerm[] = [];

  const withoutExcluded = raw.replace(
    NEGATED_TAG_RE,
    (_match, doubleQuoted?: string, singleQuoted?: string, bare?: string) => {
      const value = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim().toLowerCase();
      if (value && !excludedSeen.has(value)) {
        excludedSeen.add(value);
        excludedTags.push(value);
      }
      return " ";
    },
  );

  const withoutScoped = withoutExcluded.replace(
    SCOPED_TERM_RE,
    (_match, rawField: string, doubleQuoted?: string, singleQuoted?: string, bare?: string) => {
      const value = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim().toLowerCase();
      if (value) {
        scopedTerms.push({
          field: normalizeScopedField(rawField),
          value,
        });
      }
      return " ";
    },
  );

  const text = withoutScoped.replace(/\s+/g, " ").trim();
  const terms = text ? text.toLowerCase().split(/\s+/).filter(Boolean) : [];

  return {
    text,
    terms,
    excludedTags,
    scopedTerms,
  };
}

export function getCharacterTagsFromData(data: CharacterSearchData | null | undefined): string[] {
  if (!data || !Array.isArray(data.tags)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const rawTag of data.tags) {
    if (typeof rawTag !== "string") continue;
    const trimmed = rawTag.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(trimmed);
  }

  return tags;
}

export function characterHasAnyExcludedTag(
  data: CharacterSearchData | null | undefined,
  excludedTags: Iterable<string> | null | undefined,
): boolean {
  if (!excludedTags) return false;
  const excluded = new Set<string>();
  for (const tag of excludedTags) {
    const normalized = tag.trim().toLowerCase();
    if (normalized) excluded.add(normalized);
  }
  if (excluded.size === 0) return false;

  return getCharacterTagsFromData(data).some((tag) => excluded.has(tag.toLowerCase()));
}

export function countIncludedTagMatches(
  data: CharacterSearchData | null | undefined,
  includedTags: Iterable<string> | null | undefined,
): number {
  if (!includedTags) return 0;
  const included = new Set<string>();
  for (const tag of includedTags) {
    const normalized = tag.trim().toLowerCase();
    if (normalized) included.add(normalized);
  }
  if (included.size === 0) return 0;

  let matches = 0;
  for (const tag of getCharacterTagsFromData(data)) {
    if (included.has(tag.toLowerCase())) {
      matches += 1;
    }
  }
  return matches;
}

export function characterMatchesScopedSearchTerms({
  data,
  comment,
  scopedTerms,
}: {
  data: CharacterSearchData | null | undefined;
  comment?: string | null;
  scopedTerms: readonly CharacterScopedSearchTerm[];
}): boolean {
  if (scopedTerms.length === 0) return true;

  let cachedTags: string[] | null = null;
  const getLowerTags = () => {
    if (!cachedTags) {
      cachedTags = getCharacterTagsFromData(data).map((tag) => tag.toLowerCase());
    }
    return cachedTags;
  };

  return scopedTerms.every(({ field, value }) => {
    const needle = value.trim().toLowerCase();
    if (!needle) return true;

    switch (field) {
      case "name":
        return readLowerText(data?.name).includes(needle);
      case "title":
        return readLowerText(comment).includes(needle);
      case "description":
        return readLowerText(data?.description).includes(needle);
      case "personality":
        return readLowerText(data?.personality).includes(needle);
      case "tag":
        return getLowerTags().some((tag) => tag.includes(needle));
    }
  });
}
