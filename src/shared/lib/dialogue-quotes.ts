export const QUOTE_FORMATS = ["straight", "typographic"] as const;

export type QuoteFormat = (typeof QUOTE_FORMATS)[number];

export const DIALOGUE_QUOTE_PATTERN_SOURCE =
  '(?:""(?:(?!"")[^\\r\\n])+?""|"[^"\\r\\n]+"|\\u201c[^\\u201d\\r\\n]+\\u201d|\\u00ab[^\\u00bb\\r\\n]+\\u00bb|\\u300c[^\\u300d\\r\\n]+\\u300d|\\u300e[^\\u300f\\r\\n]+\\u300f)';

export const DIALOGUE_QUOTE_CAPTURE_GROUP_PATTERN_SOURCE =
  '""((?:(?!"")[^\\r\\n])+?)""|"([^"\\r\\n]+)"|\\u201c([^\\u201d\\r\\n]+)\\u201d|\\u00ab([^\\u00bb\\r\\n]+)\\u00bb|\\u300c([^\\u300d\\r\\n]+)\\u300d|\\u300e([^\\u300f\\r\\n]+)\\u300f';

const PROTECTED_SPAN_RE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|(`+)[^`\n]*\2|<\/?[a-zA-Z][^>]*>)/g;
const OPENING_PRECEDER_RE = /[\s([{<>:\u2014\u2013\-/*_~"\u201c'\u2018]/;

const SURROUNDING_QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['""', '""'],
  ['"', '"'],
  ["\u201c", "\u201d"],
  ["\u00ab", "\u00bb"],
  ["\u300c", "\u300d"],
  ["\u300e", "\u300f"],
];

export function normalizeQuoteFormat(value: unknown): QuoteFormat {
  return value === "typographic" ? "typographic" : "straight";
}

function formatPlainSegment(fullText: string, start: number, end: number, format: QuoteFormat): string {
  const segment = fullText.slice(start, end);
  if (!segment) return segment;

  if (format === "straight") {
    return segment.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'");
  }

  let output = "";
  for (let offset = 0; offset < segment.length; offset += 1) {
    const ch = segment[offset]!;
    if (ch !== '"' && ch !== "'" && ch !== "\u201c" && ch !== "\u201d" && ch !== "\u2018" && ch !== "\u2019") {
      output += ch;
      continue;
    }

    const index = start + offset;
    const prev = index > 0 ? fullText[index - 1] : undefined;
    const next = index + 1 < fullText.length ? fullText[index + 1] : undefined;
    const isOpening = prev === undefined || (next !== undefined && !/\s/.test(next) && OPENING_PRECEDER_RE.test(prev));

    if (ch === '"' || ch === "\u201c" || ch === "\u201d") {
      output += isOpening ? "\u201c" : "\u201d";
    } else {
      output += isOpening ? "\u2018" : "\u2019";
    }
  }

  return output;
}

export function formatTextQuotes(text: string, format: QuoteFormat): string {
  if (!text) return text;

  PROTECTED_SPAN_RE.lastIndex = 0;
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = PROTECTED_SPAN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += formatPlainSegment(text, lastIndex, match.index, format);
    }
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    result += formatPlainSegment(text, lastIndex, text.length, format);
  }

  return result;
}

export function stripSurroundingDialogueQuotes(text: string): string {
  const trimmed = text.trim();
  for (const [open, close] of SURROUNDING_QUOTE_PAIRS) {
    if (trimmed.length >= open.length + close.length && trimmed.startsWith(open) && trimmed.endsWith(close)) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim();
    }
  }
  return trimmed;
}
