// Fitting a recalled memory into its share of the prompt.
//
// Recalled memories are whole chat exchanges (the user's turn, then the reply), often two or three times longer
// than one memory's share. The plain cut keeps the start and the end and drops the middle, which is often where
// the thing the latest message asks about happened. So: keep the opening (it says what the user did or said),
// then spend the rest on the run of sentences that covers the most of the latest message's words, weighted like
// recall ranking (rare, asked-about words count most). That is used only when it covers more of those words than
// the plain cut, and it is never longer than the plain cut.

import type { DistinctiveTermWeights } from "./distinctive-terms";

const RECALL_TRUNCATION_MARKER = "\n...[recalled memory truncated]...\n";
// Share of the space kept for the memory's opening when the rest goes to the part the message points at.
const OPENING_SHARE = 0.5;

/** What the latest message asks about, in the same terms recall ranking uses. */
export interface RecallTrimFocus {
  queryFocus: ReadonlyMap<string, number>;
  weights: DistinctiveTermWeights;
  tokenize(text: string): Iterable<string>;
}

/** Shortens `content` to about `tokenBudget` tokens (4 characters each), keeping the part the question points at. */
export function trimRecalledMemory(content: string, tokenBudget: number, focus?: RecallTrimFocus | null): string {
  const maxChars = Math.max(32, tokenBudget * 4);
  if (content.length <= maxChars) return content;
  const plain = headAndTail(content, maxChars);
  if (!focus) return plain.text;
  const focused = focusedCut(content, plain.text.length, focus);
  return focused && focused.score > coverage(plain.parts, focus) ? focused.text : plain.text;
}

function headAndTail(content: string, maxChars: number): { text: string; parts: string[] } {
  const availableChars = maxChars - RECALL_TRUNCATION_MARKER.length;
  if (availableChars <= 0) {
    const text = content.slice(0, maxChars);
    return { text, parts: [text] };
  }
  const headChars = Math.max(16, Math.ceil(availableChars * 0.7));
  const tailChars = Math.max(16, availableChars - headChars);
  const head = content.slice(0, headChars).trimEnd();
  const tail = content.slice(-tailChars).trimStart();
  return { text: `${head}${RECALL_TRUNCATION_MARKER}${tail}`, parts: [head, tail] };
}

/** Weighted share of the message's words found in `parts`; each word counts once. */
function coverage(parts: string[], focus: RecallTrimFocus): number {
  const covered = new Map<string, number>();
  for (const part of parts) for (const [term, value] of focusTerms(part, focus)) covered.set(term, value);
  return sum(covered.values());
}

function focusTerms(text: string, focus: RecallTrimFocus): Map<string, number> {
  const terms = new Map<string, number>();
  for (const token of focus.tokenize(text)) {
    const value = (focus.queryFocus.get(token) ?? 0) * focus.weights.weight(token);
    if (value > 0) terms.set(token, value);
  }
  return terms;
}

const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

// A sentence ends at sentence punctuation (with any closing quote or action mark) before whitespace, or at a line break.
const SENTENCE_END = /[.!?]+["”’*)\]]*(?=\s)|\n/g;

function sentenceSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let start = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = (match.index ?? 0) + match[0].length;
    if (end > start) spans.push([start, end]);
    start = end;
  }
  if (start < text.length) spans.push([start, text.length]);
  return spans;
}

/** The opening plus the best-covering run of whole sentences after it, within `limit` characters. */
function focusedCut(content: string, limit: number, focus: RecallTrimFocus): { text: string; score: number } | null {
  const spans = sentenceSpans(content);
  const sentenceTerms = spans.map(([start, end]) => focusTerms(content.slice(start, end), focus));
  const slice = (first: number, last: number) => content.slice(spans[first]![0], spans[last]![1]).trim();

  // Opening: whole sentences from the start, up to its share of the space (none if the first sentence is too long).
  let openingEnd = -1;
  while (openingEnd + 1 < spans.length && slice(0, openingEnd + 1).length <= limit * OPENING_SHARE) openingEnd += 1;
  const opening = openingEnd >= 0 ? slice(0, openingEnd) : "";
  const openingTerms = new Map<string, number>();
  for (let index = 0; index <= openingEnd; index += 1) {
    for (const [term, value] of sentenceTerms[index]!) openingTerms.set(term, value);
  }

  let best: { text: string; score: number } | null = null;
  for (let first = openingEnd + 1; first < spans.length; first += 1) {
    const covered = new Map(openingTerms);
    let text: string | null = null;
    for (let last = first; last < spans.length; last += 1) {
      const candidate = cutText(opening, openingEnd, first, last, spans.length, slice);
      if (candidate.length > limit) break;
      text = candidate;
      for (const [term, value] of sentenceTerms[last]!) covered.set(term, value);
    }
    if (text === null) continue;
    const score = sum(covered.values());
    if (!best || score > best.score) best = { text, score };
  }
  return best;
}

// Opening, a marker where sentences were left out, the chosen sentences, and a marker if the end was left out.
function cutText(
  opening: string,
  openingEnd: number,
  first: number,
  last: number,
  sentenceCount: number,
  slice: (first: number, last: number) => string,
): string {
  const marker = RECALL_TRUNCATION_MARKER;
  const adjoinsOpening = first === openingEnd + 1;
  const start = adjoinsOpening ? "" : opening ? `${opening}${marker}` : marker.trimStart();
  const body = adjoinsOpening ? slice(0, last) : slice(first, last);
  return `${start}${body}${last === sentenceCount - 1 ? "" : marker.trimEnd()}`;
}
