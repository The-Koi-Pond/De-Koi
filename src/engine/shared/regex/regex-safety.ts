export interface PatternSafetyOptions {
  maxLength?: number;
  maxStarHeight?: number;
  maxRepetition?: number;
}

const DEFAULT_MAX_LENGTH = 1000;
const DEFAULT_MAX_STAR_HEIGHT = 1;
const DEFAULT_MAX_REPETITION = 100;

type AtomShape =
  | { kind: "wildcard" }
  | { kind: "word" }
  | { kind: "nonword" }
  | { kind: "digit" }
  | { kind: "nondigit" }
  | { kind: "space" }
  | { kind: "nonspace" }
  | { kind: "literal"; char: string }
  | { kind: "class"; raw: string }
  | { kind: "group" };

interface AtomInfo {
  shape: AtomShape;
  isGroup: boolean;
  isZeroWidth: boolean;
  hasAlternation: boolean;
  hasLookaround: boolean;
  starHeight: number;
}

interface GroupFrame {
  isLookaround: boolean;
  hasAlternation: boolean;
  hasLookaround: boolean;
  maxStarHeight: number;
  prevUnboundedAtom: AtomShape | null;
}

function isWildcardCharClass(inner: string): boolean {
  if (inner === "^") return true;
  const normalized = inner.replace(/\s+/g, "");
  return (
    normalized === "\\s\\S" ||
    normalized === "\\S\\s" ||
    normalized === "\\w\\W" ||
    normalized === "\\W\\w" ||
    normalized === "\\d\\D" ||
    normalized === "\\D\\d"
  );
}

function charMatchesShorthand(
  ch: string,
  kind: "word" | "nonword" | "digit" | "nondigit" | "space" | "nonspace",
): boolean {
  switch (kind) {
    case "word":
      return /\w/.test(ch);
    case "nonword":
      return /\W/.test(ch);
    case "digit":
      return /\d/.test(ch);
    case "nondigit":
      return /\D/.test(ch);
    case "space":
      return /\s/.test(ch);
    case "nonspace":
      return /\S/.test(ch);
  }
}

const SAMPLE_CHARS = ["a", "Z", "0", "_", " ", "\n", "-", ".", "!"];

function atomMatchesSample(atom: AtomShape, ch: string): boolean {
  switch (atom.kind) {
    case "wildcard":
    case "group":
      return true;
    case "literal":
      return atom.char.toLowerCase() === ch.toLowerCase();
    case "word":
    case "nonword":
    case "digit":
    case "nondigit":
    case "space":
    case "nonspace":
      return charMatchesShorthand(ch, atom.kind);
    case "class":
      try {
        return new RegExp(atom.raw, "i").test(ch);
      } catch {
        return true;
      }
  }
}

function atomsOverlap(a: AtomShape, b: AtomShape): boolean {
  if (a.kind === "wildcard" || b.kind === "wildcard") return true;
  if (a.kind === "group" || b.kind === "group") return true;

  if (a.kind === "literal" && b.kind === "literal") {
    return a.char.toLowerCase() === b.char.toLowerCase();
  }
  if (a.kind === "literal" && b.kind !== "class" && b.kind !== "literal") {
    return charMatchesShorthand(a.char, b.kind);
  }
  if (b.kind === "literal" && a.kind !== "class" && a.kind !== "literal") {
    return charMatchesShorthand(b.char, a.kind);
  }

  if (a.kind === "class" && b.kind === "class" && a.raw === b.raw) {
    return true;
  }

  // Exact disjoint pairs for standard shorthand classes
  const pair = `${a.kind}:${b.kind}`;
  if (
    pair === "word:space" ||
    pair === "space:word" ||
    pair === "digit:space" ||
    pair === "space:digit" ||
    pair === "word:nonword" ||
    pair === "nonword:word" ||
    pair === "digit:nondigit" ||
    pair === "nondigit:digit" ||
    pair === "space:nonspace" ||
    pair === "nonspace:space"
  ) {
    return false;
  }

  if (a.kind === "class" || b.kind === "class") {
    if (a.kind === "literal") return atomMatchesSample(b, a.char);
    if (b.kind === "literal") return atomMatchesSample(a, b.char);
    return SAMPLE_CHARS.some((ch) => atomMatchesSample(a, ch) && atomMatchesSample(b, ch));
  }

  return true;
}

function parseBracedQuantifier(
  source: string,
  index: number,
  maxRepetition: number,
):
  | { valid: true; endIndex: number; repeats: boolean; unbounded: boolean }
  | { valid: false; isQuantifierLike: boolean } {
  const match = source.slice(index).match(/^\{(\d*)(?:,(\d*))?\}/);
  if (!match) {
    // Unclosed or malformed brace quantifier like `{,5}` or `{a}`
    if (/^\{\s*,/.test(source.slice(index))) {
      return { valid: false, isQuantifierLike: true };
    }
    return { valid: false, isQuantifierLike: false };
  }

  const full = match[0];
  const minStr = match[1] ?? "";
  const hasComma = full.includes(",");
  const maxStr = match[2] ?? "";

  if (!minStr) {
    return { valid: false, isQuantifierLike: true };
  }

  const min = Number(minStr);
  const max = !hasComma ? min : maxStr === "" ? Infinity : Number(maxStr);

  if (!Number.isFinite(min) || min > max || min > maxRepetition || max > maxRepetition) {
    return { valid: false, isQuantifierLike: true };
  }

  return {
    valid: true,
    endIndex: index + full.length,
    repeats: max > 1,
    unbounded: max === Infinity,
  };
}

export function isPatternSafe(source: unknown, options?: PatternSafetyOptions): boolean {
  if (typeof source !== "string") return false;

  const maxLength = options?.maxLength ?? DEFAULT_MAX_LENGTH;
  const maxStarHeight = options?.maxStarHeight ?? DEFAULT_MAX_STAR_HEIGHT;
  const maxRepetition = options?.maxRepetition ?? DEFAULT_MAX_REPETITION;

  if (source.length > maxLength) return false;

  const stack: GroupFrame[] = [
    {
      isLookaround: false,
      hasAlternation: false,
      hasLookaround: false,
      maxStarHeight: 0,
      prevUnboundedAtom: null,
    },
  ];

  let lastAtom: AtomInfo | null = null;
  let lastWasQuantified = false;
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    const frame = stack[stack.length - 1]!;

    // Character class [...]
    if (ch === "[") {
      const start = i;
      i += 1;
      if (i < source.length && source[i] === "^") i += 1;
      if (i < source.length && source[i] === "]") i += 1;
      let closed = false;
      while (i < source.length) {
        if (source[i] === "\\") {
          if (i + 1 >= source.length) return false;
          i += 2;
          continue;
        }
        if (source[i] === "]") {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return false;

      const rawClass = source.slice(start, i);
      const inner = source.slice(start + 1, i - 1);
      const shape: AtomShape = isWildcardCharClass(inner) ? { kind: "wildcard" } : { kind: "class", raw: rawClass };

      lastAtom = {
        shape,
        isGroup: false,
        isZeroWidth: false,
        hasAlternation: false,
        hasLookaround: false,
        starHeight: 0,
      };
      lastWasQuantified = false;
      // Only keep prevUnboundedAtom if the next token quantifies this atom; otherwise clear after checking
      if (!isQuantifierStart(source, i)) {
        frame.prevUnboundedAtom = null;
      }
      continue;
    }

    // Escape sequence
    if (ch === "\\") {
      if (i + 1 >= source.length) return false;
      const next = source[i + 1]!;

      // Reject numeric backreferences \1..\9
      if (next >= "1" && next <= "9") return false;
      // Reject named backreferences \k<...>
      if (next === "k" && source[i + 2] === "<") return false;

      let advance = 2;
      let shape: AtomShape = { kind: "literal", char: next };
      let isZeroWidth = false;

      if (next === "w") shape = { kind: "word" };
      else if (next === "W") shape = { kind: "nonword" };
      else if (next === "d") shape = { kind: "digit" };
      else if (next === "D") shape = { kind: "nondigit" };
      else if (next === "s") shape = { kind: "space" };
      else if (next === "S") shape = { kind: "nonspace" };
      else if (next === "b" || next === "B") isZeroWidth = true;
      else if (next === "x" && i + 3 < source.length) {
        advance = 4;
        shape = { kind: "literal", char: String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16) || 0) };
      } else if (next === "u") {
        if (source[i + 2] === "{") {
          const closeBrace = source.indexOf("}", i + 3);
          if (closeBrace < 0) return false;
          advance = closeBrace - i + 1;
        } else if (i + 5 < source.length) {
          advance = 6;
        }
      } else if ((next === "p" || next === "P") && source[i + 2] === "{") {
        const closeBrace = source.indexOf("}", i + 3);
        if (closeBrace < 0) return false;
        advance = closeBrace - i + 1;
        shape = { kind: "class", raw: source.slice(i, closeBrace + 1) };
      } else if (next === "c" && i + 2 < source.length) {
        advance = 3;
      }

      i += advance;
      lastAtom = {
        shape,
        isGroup: false,
        isZeroWidth,
        hasAlternation: false,
        hasLookaround: false,
        starHeight: 0,
      };
      lastWasQuantified = false;
      if (!isZeroWidth && !isQuantifierStart(source, i)) {
        frame.prevUnboundedAtom = null;
      }
      continue;
    }

    // Group open
    if (ch === "(") {
      let isLookaround = false;
      i += 1;
      if (source[i] === "?") {
        const prefix = source.slice(i, i + 3);
        if (prefix.startsWith("?=") || prefix.startsWith("?!")) {
          isLookaround = true;
          i += 2;
        } else if (prefix === "?<=" || prefix === "?<!") {
          isLookaround = true;
          i += 3;
        } else if (source[i + 1] === ":") {
          i += 2;
        } else if (source[i + 1] === "<") {
          const closeAngle = source.indexOf(">", i + 2);
          if (closeAngle < 0) return false;
          i = closeAngle + 1;
        }
      }

      stack.push({
        isLookaround,
        hasAlternation: false,
        hasLookaround: isLookaround,
        maxStarHeight: 0,
        prevUnboundedAtom: null,
      });
      lastAtom = null;
      lastWasQuantified = false;
      continue;
    }

    // Alternation
    if (ch === "|") {
      frame.hasAlternation = true;
      frame.prevUnboundedAtom = null;
      lastAtom = null;
      lastWasQuantified = false;
      i += 1;
      continue;
    }

    // Group close
    if (ch === ")") {
      if (stack.length <= 1) return false;
      const closed = stack.pop()!;
      const parent = stack[stack.length - 1]!;
      if (closed.hasLookaround) {
        parent.hasLookaround = true;
      }
      if (closed.hasAlternation) {
        parent.hasAlternation = true;
      }
      if (closed.maxStarHeight > parent.maxStarHeight) {
        parent.maxStarHeight = closed.maxStarHeight;
      }

      i += 1;
      lastAtom = {
        shape: { kind: "group" },
        isGroup: true,
        isZeroWidth: closed.isLookaround,
        hasAlternation: closed.hasAlternation,
        hasLookaround: closed.hasLookaround,
        starHeight: closed.maxStarHeight,
      };
      lastWasQuantified = false;
      if (!closed.isLookaround && !isQuantifierStart(source, i)) {
        parent.prevUnboundedAtom = null;
      }
      continue;
    }

    // Quantifiers: *, +, ?, {n,m}
    if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      let repeats = false;
      let unbounded = false;
      let nextIndex = i + 1;

      if (ch === "*") {
        repeats = true;
        unbounded = true;
      } else if (ch === "+") {
        repeats = true;
        unbounded = true;
      } else if (ch === "?") {
        repeats = false;
        unbounded = false;
      } else {
        const parsed = parseBracedQuantifier(source, i, maxRepetition);
        if (!parsed.valid) {
          if (parsed.isQuantifierLike) return false;
          // Literal `{`
          lastAtom = {
            shape: { kind: "literal", char: "{" },
            isGroup: false,
            isZeroWidth: false,
            hasAlternation: false,
            hasLookaround: false,
            starHeight: 0,
          };
          lastWasQuantified = false;
          i += 1;
          if (!isQuantifierStart(source, i)) {
            frame.prevUnboundedAtom = null;
          }
          continue;
        }
        repeats = parsed.repeats;
        unbounded = parsed.unbounded;
        nextIndex = parsed.endIndex;
      }

      if (!lastAtom || lastWasQuantified) return false;

      // Consume optional lazy modifier `?`
      if (source[nextIndex] === "?") {
        nextIndex += 1;
      }

      if (repeats) {
        if (lastAtom.isGroup && (lastAtom.hasAlternation || lastAtom.hasLookaround)) {
          return false;
        }
        const nextStarHeight = lastAtom.starHeight + 1;
        if (nextStarHeight > maxStarHeight) {
          return false;
        }
        if (nextStarHeight > frame.maxStarHeight) {
          frame.maxStarHeight = nextStarHeight;
        }
      }

      if (unbounded) {
        if (frame.prevUnboundedAtom && atomsOverlap(frame.prevUnboundedAtom, lastAtom.shape)) {
          return false;
        }
        frame.prevUnboundedAtom = lastAtom.shape;
      } else if (!lastAtom.isZeroWidth) {
        frame.prevUnboundedAtom = null;
      }

      lastWasQuantified = true;
      i = nextIndex;
      continue;
    }

    // Anchors ^ and $
    if (ch === "^" || ch === "$") {
      lastAtom = {
        shape: { kind: "literal", char: ch },
        isGroup: false,
        isZeroWidth: true,
        hasAlternation: false,
        hasLookaround: false,
        starHeight: 0,
      };
      lastWasQuantified = false;
      i += 1;
      continue;
    }

    // Dot wildcard or literal character
    const shape: AtomShape = ch === "." ? { kind: "wildcard" } : { kind: "literal", char: ch };
    lastAtom = {
      shape,
      isGroup: false,
      isZeroWidth: false,
      hasAlternation: false,
      hasLookaround: false,
      starHeight: 0,
    };
    lastWasQuantified = false;
    i += 1;
    if (!isQuantifierStart(source, i)) {
      frame.prevUnboundedAtom = null;
    }
  }

  return stack.length === 1;
}

function isQuantifierStart(source: string, index: number): boolean {
  const ch = source[index];
  return ch === "*" || ch === "+" || ch === "?" || ch === "{";
}
