import { isPatternSafe } from "./regex-safety";

export interface KeywordMatchOptions {
  useRegex: boolean;
  matchWholeWords: boolean;
  caseSensitive: boolean;
}

export interface PreparedKeywordMatchOptions {
  regexExecutor?: (regex: RegExp, text: string) => boolean | Promise<boolean>;
}

interface PreparedKeywordEntry {
  key: string;
  regex: RegExp | null;
  literal: string | null;
  caseSensitive: boolean;
}

export interface PreparedKeywordMatcher {
  entries: PreparedKeywordEntry[];
  needsLowerText: boolean;
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileLiteralEntry(key: string, options: KeywordMatchOptions): PreparedKeywordEntry {
  if (options.matchWholeWords) {
    const escaped = escapeRegExpLiteral(key);
    return {
      key,
      regex: new RegExp(`\\b${escaped}\\b`, options.caseSensitive ? "" : "i"),
      literal: null,
      caseSensitive: options.caseSensitive,
    };
  }
  return {
    key,
    regex: null,
    literal: options.caseSensitive ? key : key.toLowerCase(),
    caseSensitive: options.caseSensitive,
  };
}

export function prepareKeywordMatcher(keys: readonly string[], options: KeywordMatchOptions): PreparedKeywordMatcher {
  const entries: PreparedKeywordEntry[] = [];
  let needsLowerText = false;

  for (const rawKey of keys) {
    const key = rawKey.trim();
    if (!key) continue;

    if (options.useRegex && isPatternSafe(key)) {
      try {
        const regex = new RegExp(key, options.caseSensitive ? "" : "i");
        entries.push({ key, regex, literal: null, caseSensitive: options.caseSensitive });
        continue;
      } catch {
        // Fall back to literal matching when regex is invalid.
      }
    }

    const literalEntry = compileLiteralEntry(key, options);
    if (literalEntry.literal !== null && !literalEntry.caseSensitive) {
      needsLowerText = true;
    }
    entries.push(literalEntry);
  }

  return { entries, needsLowerText };
}

function testEntrySync(entry: PreparedKeywordEntry, text: string, lowerText: string): boolean {
  if (entry.regex) {
    entry.regex.lastIndex = 0;
    return entry.regex.test(text);
  }
  if (entry.literal === null) return false;
  return entry.caseSensitive ? text.includes(entry.literal) : lowerText.includes(entry.literal);
}

async function testEntryAsync(
  entry: PreparedKeywordEntry,
  text: string,
  lowerText: string,
  regexExecutor?: (regex: RegExp, text: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (entry.regex) {
    entry.regex.lastIndex = 0;
    if (regexExecutor) {
      return Boolean(await regexExecutor(entry.regex, text));
    }
    return entry.regex.test(text);
  }
  if (entry.literal === null) return false;
  return entry.caseSensitive ? text.includes(entry.literal) : lowerText.includes(entry.literal);
}

export function testPrimaryKeys(
  keys: readonly string[],
  text: string,
  options: KeywordMatchOptions,
): { matched: boolean; matchedKeys: string[] } {
  const matcher = prepareKeywordMatcher(keys, options);
  const lowerText = matcher.needsLowerText ? text.toLowerCase() : "";
  const matchedKeys: string[] = [];

  for (const entry of matcher.entries) {
    if (testEntrySync(entry, text, lowerText)) {
      matchedKeys.push(entry.key);
    }
  }

  return { matched: matchedKeys.length > 0, matchedKeys };
}

export async function testPreparedPrimaryKeysAsync(
  matcher: PreparedKeywordMatcher,
  text: string,
  options?: PreparedKeywordMatchOptions,
): Promise<{ matched: boolean; matchedKeys: string[] }> {
  const lowerText = matcher.needsLowerText ? text.toLowerCase() : "";
  const matchedKeys: string[] = [];

  for (const entry of matcher.entries) {
    if (await testEntryAsync(entry, text, lowerText, options?.regexExecutor)) {
      matchedKeys.push(entry.key);
    }
  }

  return { matched: matchedKeys.length > 0, matchedKeys };
}

export async function testPreparedSecondaryKeysAsync(
  matcher: PreparedKeywordMatcher,
  text: string,
  logic: "and" | "or" | "and_all" | "not" | "not_all" | string,
  options?: PreparedKeywordMatchOptions,
): Promise<boolean> {
  if (matcher.entries.length === 0) return true;

  const lowerText = matcher.needsLowerText ? text.toLowerCase() : "";
  let anyMatched = false;
  let allMatched = true;

  for (const entry of matcher.entries) {
    const matched = await testEntryAsync(entry, text, lowerText, options?.regexExecutor);
    if (matched) {
      anyMatched = true;
    } else {
      allMatched = false;
    }
  }

  switch (logic) {
    case "and_all":
      return allMatched;
    case "not":
      return !anyMatched;
    case "not_all":
      return !allMatched;
    case "and":
    case "or":
    default:
      return anyMatched;
  }
}
