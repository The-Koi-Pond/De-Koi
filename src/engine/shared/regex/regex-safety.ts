// Static safety heuristic for user-supplied regex patterns.
//
// Catches common exponential and superlinear ReDoS shapes — nested quantifiers
// like (a+)+, (a*)*, (a+|b)+; repeated alternating groups like (a|a)+, (a|aa)*;
// repeated lookarounds; backreferences like (.+)\1; overlapping adjacent
// unbounded quantifiers like .*.* or \w+\w+; plus pathological repetition counts
// and oversized sources — before the pattern is ever handed to RegExp.
//
// The lorebook regex executor also runs patterns inside an interruptible Web
// Worker (browser/Tauri) or timed VM isolate (hosted Node runner) with hard
// execution deadlines and capped input lengths.

export interface PatternSafetyOptions {
  /** Reject any source string longer than this. Default 1000. */
  maxLength?: number;
  /** Reject star height greater than this. 1 allows `a+`, `(a+)`, `(a)+`; rejects `(a+)+`. Default 1. */
  maxStarHeight?: number;
  /** Reject `{n,m}` (or `{n,}`) where m (or the unbounded upper) exceeds this. Default 100. */
  maxRepetition?: number;
}

const DEFAULTS: Required<PatternSafetyOptions> = {
  maxLength: 1000,
  maxStarHeight: 1,
  maxRepetition: 100,
};

interface QuantifierInfo {
  nextIndex: number;
  /** True when the quantifier can repeat an atom more than once (`*`, `+`, `{n,m}` with upper > 1). */
  repeats: boolean;
  /** True when the quantifier has no upper bound (`*` or `+`). */
  unbounded: boolean;
}

interface UnboundedAtomToken {
  signature: string;
  isWildcard: boolean;
}

/**
 * Decide whether a regex source string is safe to compile and run against
 * untrusted input. Returns false for patterns likely to cause catastrophic
 * backtracking; the caller should fall back to literal substring matching.
 */
export function isPatternSafe(source: string, options: PatternSafetyOptions = {}): boolean {
  const { maxLength, maxStarHeight, maxRepetition } = { ...DEFAULTS, ...options };

  if (typeof source !== "string") return false;
  if (source.length === 0) return true;
  if (source.length > maxLength) return false;

  let i = 0;
  let groupDepth = 0;
  // Per-open-group tracking stacks:
  //   groupInnerHeight: max star height of atoms inside the group
  //   groupHasAlternation: whether the group (or any nested group inside it) contains `|`
  //   groupHasLookaround: whether the group contains a lookahead/lookbehind
  const groupInnerHeight: number[] = [];
  const groupHasAlternation: boolean[] = [];
  const groupHasLookaround: boolean[] = [];
  // Tracks the immediately preceding unbounded atom at each nesting level so adjacent
  // overlapping unbounded quantifiers (e.g. `.*.*`, `a+.*`, `\w+\w+`) are caught.
  const prevUnboundedAtDepth: Array<UnboundedAtomToken | null> = [null];
  let topLevelHeight = 0;

  const recordAtomHeight = (h: number) => {
    if (groupDepth > 0) {
      const idx = groupInnerHeight.length - 1;
      if (h > groupInnerHeight[idx]!) groupInnerHeight[idx] = h;
    } else if (h > topLevelHeight) {
      topLevelHeight = h;
    }
  };

  const checkAdjacentUnbounded = (atom: UnboundedAtomToken | null): boolean => {
    const prev = prevUnboundedAtDepth[groupDepth] ?? null;
    if (atom && prev && (atom.isWildcard || prev.isWildcard || atom.signature === prev.signature)) {
      return false;
    }
    prevUnboundedAtDepth[groupDepth] = atom;
    return true;
  };

  while (i < source.length) {
    const c = source[i]!;

    if (c === "|") {
      if (groupDepth > 0) {
        groupHasAlternation[groupDepth - 1] = true;
      }
      prevUnboundedAtDepth[groupDepth] = null;
      i += 1;
      continue;
    }

    if (c === "\\") {
      const next = source[i + 1];
      if (next === undefined) return false; // Trailing backslash
      // Reject numeric backreferences (\1-\9) and named backreferences (\k<name>) because
      // backreferences can trigger exponential backtracking even at star height 1.
      if (next >= "1" && next <= "9") return false;
      if (next === "k" && source[i + 2] === "<") return false;

      const atomSignature = `\\${next}`;
      const after = source[i + 2];
      const quant = isQuantifierStart(after) ? consumeQuantifier(source, i + 2, maxRepetition) : null;
      if (isQuantifierStart(after) && quant === null) return false;
      recordAtomHeight(quant ? 1 : 0);
      if (!checkAdjacentUnbounded(quant?.unbounded ? { signature: atomSignature, isWildcard: false } : null)) {
        return false;
      }
      i = quant ? quant.nextIndex : i + 2;
      continue;
    }

    if (c === "[") {
      const closeIdx = findCharClassClose(source, i);
      if (closeIdx === -1) return false;
      const rawClass = source.slice(i, closeIdx + 1);
      const after = source[closeIdx + 1];
      const quant = isQuantifierStart(after) ? consumeQuantifier(source, closeIdx + 1, maxRepetition) : null;
      if (isQuantifierStart(after) && quant === null) return false;
      recordAtomHeight(quant ? 1 : 0);
      if (
        !checkAdjacentUnbounded(
          quant?.unbounded ? { signature: rawClass, isWildcard: isWildcardCharClass(rawClass) } : null,
        )
      ) {
        return false;
      }
      i = quant ? quant.nextIndex : closeIdx + 1;
      continue;
    }

    if (c === "(") {
      prevUnboundedAtDepth[groupDepth] = null;
      groupDepth += 1;
      groupInnerHeight.push(0);
      groupHasAlternation.push(false);
      groupHasLookaround.push(false);
      prevUnboundedAtDepth.push(null);

      // Skip group prefix: (?:, (?=, (?!, (?<=, (?<!, (?<name>
      if (source[i + 1] === "?") {
        if (source[i + 2] === "<" && source[i + 3] !== "=" && source[i + 3] !== "!") {
          // Named capture (?<name>...)
          const close = source.indexOf(">", i + 3);
          if (close === -1) return false;
          i = close + 1;
        } else {
          const isLookaround =
            source[i + 2] === "=" ||
            source[i + 2] === "!" ||
            (source[i + 2] === "<" && (source[i + 3] === "=" || source[i + 3] === "!"));
          if (isLookaround) {
            groupHasLookaround[groupDepth - 1] = true;
            if (groupDepth > 1) {
              groupHasLookaround[groupDepth - 2] = true;
            }
          }
          i += 3;
          if (source[i - 1] === "<") i += 1; // (?<= or (?<!
        }
      } else {
        i += 1;
      }
      continue;
    }

    if (c === ")") {
      if (groupDepth === 0) return false;
      const innerHeight = groupInnerHeight.pop() ?? 0;
      const innerHasAlternation = groupHasAlternation.pop() ?? false;
      const innerHasLookaround = groupHasLookaround.pop() ?? false;
      prevUnboundedAtDepth.pop();
      groupDepth -= 1;

      const after = source[i + 1];
      const quant = isQuantifierStart(after) ? consumeQuantifier(source, i + 1, maxRepetition) : null;
      if (isQuantifierStart(after) && quant === null) return false;

      // Repeating a group that contains alternation (`(a|a)+`, `(a|aa)*`) or lookaround
      // causes exponential backtracking even when star height is 1.
      if (quant?.repeats && (innerHasAlternation || innerHasLookaround)) {
        return false;
      }

      if (groupDepth > 0) {
        if (innerHasAlternation) groupHasAlternation[groupDepth - 1] = true;
        if (innerHasLookaround) groupHasLookaround[groupDepth - 1] = true;
      }

      const groupHeight = innerHeight + (quant ? 1 : 0);
      if (groupHeight > maxStarHeight) return false;
      recordAtomHeight(groupHeight);
      prevUnboundedAtDepth[groupDepth] = null;
      i = quant ? quant.nextIndex : i + 1;
      continue;
    }

    // Plain literal character or `.`: atom of height 0 unless quantified, then 1.
    const after = source[i + 1];
    const quant = isQuantifierStart(after) ? consumeQuantifier(source, i + 1, maxRepetition) : null;
    if (isQuantifierStart(after) && quant === null) return false;
    recordAtomHeight(quant ? 1 : 0);
    if (!checkAdjacentUnbounded(quant?.unbounded ? { signature: c, isWildcard: c === "." } : null)) {
      return false;
    }
    i = quant ? quant.nextIndex : i + 1;
  }

  if (groupDepth !== 0) return false; // Unbalanced
  if (topLevelHeight > maxStarHeight) return false;
  return true;
}

function isWildcardCharClass(rawClass: string): boolean {
  return (
    rawClass === "[\\s\\S]" ||
    rawClass === "[\\S\\s]" ||
    rawClass === "[\\w\\W]" ||
    rawClass === "[\\W\\w]" ||
    rawClass === "[\\d\\D]" ||
    rawClass === "[\\D\\d]"
  );
}

function isQuantifierStart(ch: string | undefined): boolean {
  return ch === "*" || ch === "+" || ch === "?" || ch === "{";
}

/** Advance past a quantifier starting at `i`, validating `{n,m}` bounds. Returns info, or null if invalid/over budget. */
function consumeQuantifier(source: string, i: number, maxRepetition: number): QuantifierInfo | null {
  const c = source[i];
  if (c === "*" || c === "+" || c === "?") {
    const next = source[i + 1];
    const nextIndex = next === "?" || next === "+" ? i + 2 : i + 1;
    const unbounded = c === "*" || c === "+";
    return { nextIndex, repeats: unbounded, unbounded };
  }
  if (c === "{") {
    const close = source.indexOf("}", i + 1);
    if (close === -1) return null;
    const body = source.slice(i + 1, close);
    const m = /^(\d+)(,(\d*))?$/.exec(body);
    if (!m) return null;
    const lo = Number(m[1]);
    const upperRaw = m[3];
    const hi = m[2] === undefined ? lo : upperRaw === "" || upperRaw === undefined ? Infinity : Number(upperRaw);
    if (!Number.isFinite(lo) || lo > maxRepetition) return null;
    if (!Number.isFinite(hi) || hi > maxRepetition) return null;
    if (hi < lo) return null;
    let next = close + 1;
    if (source[next] === "?" || source[next] === "+") next += 1;
    return { nextIndex: next, repeats: hi > 1, unbounded: false };
  }
  return null;
}

function findCharClassClose(source: string, openIdx: number): number {
  // The first ] after [ closes the class, except for an immediate `]` which is literal in many
  // dialects. Account for `[]...]` and escape sequences.
  let j = openIdx + 1;
  if (source[j] === "^") j += 1;
  if (source[j] === "]") j += 1; // Leading ] is literal
  while (j < source.length) {
    const c = source[j]!;
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === "]") return j;
    j += 1;
  }
  return -1;
}
