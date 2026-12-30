export type ChatModeFilter = "roleplay" | "conversation";

export interface ParsedCssRule {
  selector: string;
  body: string;
}

const SAFE_DATA_URI_RE = /^data:(?:image\/|font\/|application\/(?:font|x-font))/i;
const SAFE_FONT_DATA_URI_RE = /^data:(?:font\/|application\/(?:font|x-font))/i;
const TYPING_INDICATOR_RE = /\.mari-typing|data-typing-name/i;
const KEYWORD_ESCAPE_CHAR_RE = /^[-A-Za-z@]$/;
const IDENT_CHAR_RE = /[A-Za-z0-9_-]/;
const HEX_DIGIT_RE = /[0-9a-fA-F]/;
const CONTENT_MAX_LEN = 200;

const BLOCKED_THEME_TOKENS = new Set([
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--border",
  "--input",
  "--ring",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-ring",
  "--color-background",
  "--color-foreground",
  "--color-card",
  "--color-card-foreground",
  "--color-popover",
  "--color-popover-foreground",
  "--color-primary",
  "--color-primary-foreground",
  "--color-secondary",
  "--color-secondary-foreground",
  "--color-muted",
  "--color-muted-foreground",
  "--color-accent",
  "--color-accent-foreground",
  "--color-destructive",
  "--color-destructive-foreground",
  "--color-border",
  "--color-input",
  "--color-ring",
  "--color-sidebar",
  "--color-sidebar-foreground",
  "--color-sidebar-primary",
  "--color-sidebar-primary-foreground",
  "--color-sidebar-accent",
  "--color-sidebar-accent-foreground",
  "--color-sidebar-border",
  "--color-sidebar-ring",
]);

const ANIMATION_KEYWORDS = new Set([
  "none",
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
  "forwards",
  "backwards",
  "both",
  "running",
  "paused",
  "infinite",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "linear",
  "step-start",
  "step-end",
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

const CONTENT_KEYWORDS = new Set(["none", "normal", "open-quote", "close-quote", "no-open-quote", "no-close-quote"]);

const URL_FUNC_NAMES = ["-webkit-image-set(", "image-set(", "url(", "src("] as const;

function isNewline(ch: string): boolean {
  return ch === "\n" || ch === "\r" || ch === "\f";
}

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENT_CHAR_RE.test(ch);
}

/**
 * Advances through a CSS string starting at the opening quote `css[start]`.
 * Respects CSS Syntax Level 3 rules: backslash escapes (including escaped newlines)
 * continue the string, whereas an unescaped newline produces a bad-string token
 * and terminates the string immediately.
 */
function scanCssString(
  css: string,
  start: number,
): { end: number; closed: boolean; badString: boolean; rawInner: string } {
  const quote = css[start]!;
  let i = start + 1;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === "\\") {
      if (i + 1 < css.length) {
        if (css[i + 1] === "\r" && css[i + 2] === "\n") {
          i += 3;
        } else {
          i += 2;
        }
        continue;
      }
      i += 1;
      break;
    }
    if (isNewline(ch)) {
      return { end: i, closed: false, badString: true, rawInner: css.slice(start + 1, i) };
    }
    if (ch === quote) {
      return { end: i + 1, closed: true, badString: false, rawInner: css.slice(start + 1, i) };
    }
    i += 1;
  }
  return { end: i, closed: false, badString: false, rawInner: css.slice(start + 1, i) };
}

function scanCssCommentEnd(css: string, start: number): number {
  const closeIdx = css.indexOf("*/", start + 2);
  return closeIdx === -1 ? css.length : closeIdx + 2;
}

function scanBalancedBlock(css: string, openBraceIdx: number): { end: number; closed: boolean } {
  let depth = 1;
  let i = openBraceIdx + 1;
  while (i < css.length && depth > 0) {
    const ch = css[i]!;
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = scanCssString(css, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { end: i + 1, closed: true };
      }
    }
    i += 1;
  }
  return { end: i, closed: false };
}

function scanBalancedParens(css: string, openParenIdx: number): { end: number; closed: boolean } {
  let depth = 1;
  let i = openParenIdx + 1;
  while (i < css.length && depth > 0) {
    const ch = css[i]!;
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = scanCssString(css, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { end: i + 1, closed: true };
      }
    }
    i += 1;
  }
  return { end: i, closed: false };
}

function decodeCssEscapes(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      i += 1;
      continue;
    }
    if (i + 1 >= raw.length) {
      break;
    }
    const next = raw[i + 1]!;
    if (next === "\r" && raw[i + 2] === "\n") {
      i += 3;
      continue;
    }
    if (isNewline(next)) {
      i += 2;
      continue;
    }
    if (HEX_DIGIT_RE.test(next)) {
      let hexEnd = i + 1;
      while (hexEnd < raw.length && hexEnd < i + 7 && HEX_DIGIT_RE.test(raw[hexEnd]!)) {
        hexEnd += 1;
      }
      const hex = raw.slice(i + 1, hexEnd);
      let afterWs = hexEnd;
      if (afterWs < raw.length) {
        if (raw[afterWs] === "\r" && raw[afterWs + 1] === "\n") {
          afterWs += 2;
        } else if (raw[afterWs] === " " || raw[afterWs] === "\t" || isNewline(raw[afterWs]!)) {
          afterWs += 1;
        }
      }
      const codePoint = Number.parseInt(hex, 16);
      out += codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "\uFFFD";
      i = afterWs;
      continue;
    }
    out += next;
    i += 2;
  }
  return out;
}

function stripQuotedStrings(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      i = str.end;
      continue;
    }
    if (ch === "\\") {
      out += css.slice(i, i + 2);
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function stripCssComments(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function canonicalizeKeywordEscapes(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\" && i + 1 < css.length) {
      const next = css[i + 1]!;
      if (HEX_DIGIT_RE.test(next)) {
        let hexEnd = i + 1;
        while (hexEnd < css.length && hexEnd < i + 7 && HEX_DIGIT_RE.test(css[hexEnd]!)) {
          hexEnd += 1;
        }
        const hex = css.slice(i + 1, hexEnd);
        let afterWs = hexEnd;
        if (afterWs < css.length) {
          if (css[afterWs] === "\r" && css[afterWs + 1] === "\n") {
            afterWs += 2;
          } else if (css[afterWs] === " " || css[afterWs] === "\t" || isNewline(css[afterWs]!)) {
            afterWs += 1;
          }
        }
        const codePoint = Number.parseInt(hex, 16);
        const decoded = codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
        if (decoded && KEYWORD_ESCAPE_CHAR_RE.test(decoded)) {
          out += decoded;
        } else {
          out += css.slice(i, afterWs);
        }
        i = afterWs;
        continue;
      }
      if (!isNewline(next)) {
        if (KEYWORD_ESCAPE_CHAR_RE.test(next)) {
          out += next;
        } else {
          out += css.slice(i, i + 2);
        }
        i += 2;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function stripCssAtRuleStatements(css: string, ruleNames: readonly string[]): string {
  const normalizedNames = ruleNames.map((n) => n.replace(/^@/, "").toLowerCase()).filter(Boolean);
  if (normalizedNames.length === 0) return css;

  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\") {
      out += css.slice(i, i + 2);
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "@") {
      let matchedName: string | null = null;
      for (const name of normalizedNames) {
        const candidate = css.slice(i + 1, i + 1 + name.length).toLowerCase();
        const after = css[i + 1 + name.length];
        if (candidate === name && !isIdentChar(after)) {
          matchedName = name;
          break;
        }
      }
      if (matchedName) {
        let j = i + 1 + matchedName.length;
        let parenDepth = 0;
        while (j < css.length) {
          const cur = css[j]!;
          if (cur === '"' || cur === "'") {
            j = scanCssString(css, j).end;
            continue;
          }
          if (cur === "/" && css[j + 1] === "*") {
            j = scanCssCommentEnd(css, j);
            continue;
          }
          if (cur === "\\") {
            j += j + 1 < css.length ? 2 : 1;
            continue;
          }
          if (cur === "(") {
            parenDepth += 1;
          } else if (cur === ")" && parenDepth > 0) {
            parenDepth -= 1;
          } else if (parenDepth === 0) {
            if (cur === ";") {
              j += 1;
              break;
            }
            if (cur === "{") {
              j = scanBalancedBlock(css, j).end;
              break;
            }
          }
          j += 1;
        }
        i = j;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

function matchUrlFunctionAt(css: string, index: number): (typeof URL_FUNC_NAMES)[number] | null {
  if (index > 0 && isIdentChar(css[index - 1])) {
    return null;
  }
  const rest = css.slice(index, index + 18).toLowerCase();
  for (const fn of URL_FUNC_NAMES) {
    if (rest.startsWith(fn)) {
      return fn;
    }
  }
  return null;
}

function extractUrlFunctionUri(rawArg: string): { uri: string; malformed: boolean } {
  const trimmed = rawArg.trim();
  if (!trimmed) {
    return { uri: "", malformed: false };
  }
  if (trimmed[0] === '"' || trimmed[0] === "'") {
    const str = scanCssString(trimmed, 0);
    if (str.badString || !str.closed) {
      return { uri: "", malformed: true };
    }
    return { uri: decodeCssEscapes(str.rawInner).trim(), malformed: false };
  }
  return { uri: decodeCssEscapes(trimmed).trim(), malformed: false };
}

function sanitizeImageSetBody(
  body: string,
  isAllowedUri: (uri: string) => boolean,
  blockedUrlReplacement: string,
): string {
  let out = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    if (ch === "/" && body[i + 1] === "*") {
      const end = scanCssCommentEnd(body, i);
      out += body.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const str = scanCssString(body, i);
      if (!str.closed || str.badString) {
        out += '"about:invalid"';
      } else {
        const decoded = decodeCssEscapes(str.rawInner).trim();
        out += isAllowedUri(decoded) ? body.slice(i, str.end) : '"about:invalid"';
      }
      i = str.end;
      continue;
    }
    const fn = matchUrlFunctionAt(body, i);
    if (fn) {
      const openParenIdx = i + fn.length - 1;
      const paren = scanBalancedParens(body, openParenIdx);
      const rawCall = body.slice(i, paren.end);
      const inner = body.slice(openParenIdx + 1, paren.closed ? paren.end - 1 : paren.end);
      if (fn === "url(" || fn === "src(") {
        const { uri, malformed } = extractUrlFunctionUri(inner);
        out += !malformed && paren.closed && isAllowedUri(uri) ? rawCall : blockedUrlReplacement;
      } else {
        const fnHeader = body.slice(i, openParenIdx + 1);
        const sanitizedInner = sanitizeImageSetBody(inner, isAllowedUri, blockedUrlReplacement);
        out += `${fnHeader}${sanitizedInner}${paren.closed ? ")" : ""}`;
      }
      i = paren.end;
      continue;
    }
    if (ch === "\\") {
      out += body.slice(i, i + 2);
      i += i + 1 < body.length ? 2 : 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function sanitizeCssUrlFunctions(
  css: string,
  isAllowedUri: (uri: string) => boolean,
  blockedUrlReplacement: string,
): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\") {
      out += css.slice(i, i + 2);
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    const fn = matchUrlFunctionAt(css, i);
    if (fn) {
      const openParenIdx = i + fn.length - 1;
      const paren = scanBalancedParens(css, openParenIdx);
      const rawCall = css.slice(i, paren.end);
      const inner = css.slice(openParenIdx + 1, paren.closed ? paren.end - 1 : paren.end);
      if (fn === "url(" || fn === "src(") {
        const { uri, malformed } = extractUrlFunctionUri(inner);
        out += !malformed && paren.closed && isAllowedUri(uri) ? rawCall : blockedUrlReplacement;
      } else {
        const fnHeader = css.slice(i, openParenIdx + 1);
        const sanitizedInner = sanitizeImageSetBody(inner, isAllowedUri, blockedUrlReplacement);
        out += `${fnHeader}${sanitizedInner}${paren.closed ? ")" : ""}`;
      }
      i = paren.end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function parseTopLevelCssRules(css: string): ParsedCssRule[] {
  const rules: ParsedCssRule[] = [];
  let depth = 0;
  let preludeStart = 0;
  let bodyStart = 0;
  let currentSelector = "";
  let i = 0;

  while (i < css.length) {
    const ch = css[i]!;
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = scanCssString(css, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) {
        currentSelector = css.slice(preludeStart, i).trim();
        bodyStart = i + 1;
      }
      depth += 1;
    } else if (ch === "}") {
      if (depth === 0) {
        preludeStart = i + 1;
      } else {
        depth -= 1;
        if (depth === 0) {
          const body = css.slice(bodyStart, i);
          if (currentSelector) {
            rules.push({ selector: currentSelector, body });
          }
          currentSelector = "";
          preludeStart = i + 1;
        }
      }
    } else if (ch === ";" && depth === 0) {
      preludeStart = i + 1;
    }
    i += 1;
  }

  return rules;
}

export function splitCssDeclarations(declarations: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let i = 0;

  while (i < declarations.length) {
    const ch = declarations[i]!;
    if (ch === "/" && declarations[i + 1] === "*") {
      i = scanCssCommentEnd(declarations, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = scanCssString(declarations, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < declarations.length ? 2 : 1;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === "{") {
      braceDepth += 1;
    } else if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === ";" && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      parts.push(declarations.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }

  if (start < declarations.length) {
    parts.push(declarations.slice(start));
  }
  return parts;
}

export function stripCssImportant(css: string): string {
  let out = css;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/!\s*important\b/gi, "");
  } while (out !== prev);
  return out;
}

export function filterCssByMode(css: string, chatMode: ChatModeFilter): string {
  if (!css) return "";
  const chunks: string[] = [];
  let chunkStart = 0;
  let braceDepth = 0;
  let i = 0;

  while (i < css.length) {
    const ch = css[i]!;
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = scanCssString(css, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (braceDepth > 0) braceDepth -= 1;
      i += 1;
      continue;
    }
    if (ch === "@" && braceDepth === 0) {
      const match = css.slice(i).match(/^@chat-mode\s+(roleplay|conversation|game)\s*\{/i);
      if (match) {
        const before = css.slice(chunkStart, i).trim();
        if (before) chunks.push(before);
        const mode = match[1]!.toLowerCase();
        const openBraceIdx = i + match[0].length - 1;
        const block = scanBalancedBlock(css, openBraceIdx);
        const inner = css.slice(openBraceIdx + 1, block.closed ? block.end - 1 : block.end).trim();
        if (mode === chatMode && inner) {
          chunks.push(inner);
        }
        i = block.end;
        chunkStart = i;
        continue;
      }
    }
    i += 1;
  }

  const trailing = css.slice(chunkStart).trim();
  if (trailing) chunks.push(trailing);
  return chunks.join("\n");
}

export function cssTargetsTypingIndicator(css: string): boolean {
  if (!css) return false;
  const withoutComments = stripCssComments(css);
  const withoutStrings = stripQuotedStrings(withoutComments);
  return TYPING_INDICATOR_RE.test(withoutStrings);
}

function collectUrlUrisInCss(css: string): { uris: string[]; malformed: boolean } {
  const uris: string[] = [];
  let malformed = false;
  let i = 0;

  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      i = scanCssString(css, i).end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = scanCssCommentEnd(css, i);
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    const fn = matchUrlFunctionAt(css, i);
    if (fn === "url(" || fn === "src(") {
      const openParenIdx = i + fn.length - 1;
      const paren = scanBalancedParens(css, openParenIdx);
      const inner = css.slice(openParenIdx + 1, paren.closed ? paren.end - 1 : paren.end);
      const extracted = extractUrlFunctionUri(inner);
      if (!paren.closed || extracted.malformed) {
        malformed = true;
      } else {
        uris.push(extracted.uri);
      }
      i = paren.end;
      continue;
    }
    i += 1;
  }

  return { uris, malformed };
}

function isSafeFontFaceBody(body: string): boolean {
  const withoutStrings = stripQuotedStrings(body);
  if (/\blocal\s*\(/i.test(withoutStrings)) {
    return false;
  }
  const { uris, malformed } = collectUrlUrisInCss(body);
  if (malformed || uris.length === 0) {
    return false;
  }
  return uris.every((uri) => SAFE_FONT_DATA_URI_RE.test(uri));
}

function sanitizeFontFaceBlocks(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\") {
      out += css.slice(i, i + 2);
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    if (ch === "@") {
      const match = css.slice(i).match(/^@font-face\b\s*\{/i);
      if (match) {
        const openBraceIdx = i + match[0].length - 1;
        const block = scanBalancedBlock(css, openBraceIdx);
        if (!block.closed) {
          out += " ";
        } else {
          const body = css.slice(openBraceIdx + 1, block.end - 1);
          out += isSafeFontFaceBody(body) ? css.slice(i, block.end) : " ";
        }
        i = block.end;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripBalancedCall(css: string, pattern: RegExp, replacement: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\") {
      out += css.slice(i, i + 2);
      i += i + 1 < css.length ? 2 : 1;
      continue;
    }
    const match = pattern.exec(css.slice(i));
    if (match && match.index === 0) {
      const openParenIdx = i + match[0].length - 1;
      const paren = scanBalancedParens(css, openParenIdx);
      out += replacement;
      i = paren.end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripLegacyDangerousConstructs(css: string): string {
  let out = stripBalancedCall(css, /^expression\s*\(/i, " ");
  out = out.replace(/javascript\s*:/gi, " ");
  out = out.replace(/vbscript\s*:/gi, " ");
  out = out.replace(/behavior\s*:[^;{}]*/gi, " ");
  out = out.replace(/-moz-binding\s*:[^;{}]*/gi, " ");
  return out;
}

function replaceOutsideStrings(css: string, replacer: (segment: string) => string): string {
  let out = "";
  let segStart = 0;
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      if (i > segStart) {
        out += replacer(css.slice(segStart, i));
      }
      const str = scanCssString(css, i);
      out += css.slice(i, str.end);
      i = str.end;
      segStart = i;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      if (i > segStart) {
        out += replacer(css.slice(segStart, i));
      }
      const end = scanCssCommentEnd(css, i);
      out += css.slice(i, end);
      i = end;
      segStart = i;
      continue;
    }
    i += 1;
  }
  if (segStart < css.length) {
    out += replacer(css.slice(segStart));
  }
  return out;
}

export function stripDangerousCss(css: string): string {
  let out = stripCssComments(css);
  for (let pass = 0; pass < 5; pass += 1) {
    const prev = out;
    out = canonicalizeKeywordEscapes(out);
    out = sanitizeCssUrlFunctions(out, (uri) => SAFE_DATA_URI_RE.test(uri), "url(about:invalid)");
    out = stripCssAtRuleStatements(out, ["import", "namespace"]);
    out = sanitizeFontFaceBlocks(out);
    out = stripLegacyDangerousConstructs(out);
    out = replaceOutsideStrings(out, (seg) => seg.replace(/:visited\b/gi, ":link"));
    if (out === prev) break;
  }
  return out;
}

function sanitizeContentValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "''";

  const tokens: string[] = [];
  let totalStringChars = 0;
  let i = 0;

  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) {
      i += 1;
    }
    if (i >= trimmed.length) break;

    const ch = trimmed[i]!;
    if (ch === '"' || ch === "'") {
      const str = scanCssString(trimmed, i);
      if (!str.closed || str.badString) {
        return "''";
      }
      const cleaned = str.rawInner.replace(/[<>]/g, "");
      const remaining = Math.max(0, CONTENT_MAX_LEN - totalStringChars);
      const capped = cleaned.slice(0, remaining);
      totalStringChars += capped.length;
      tokens.push(`${ch}${capped}${ch}`);
      i = str.end;
      continue;
    }

    const fnMatch = trimmed.slice(i).match(/^(counters?|attr)\s*\(/i);
    if (fnMatch) {
      const openParenIdx = i + fnMatch[0].length - 1;
      const paren = scanBalancedParens(trimmed, openParenIdx);
      if (!paren.closed) return "''";
      const fnExpr = trimmed.slice(i, paren.end);
      if (/[<>]/.test(fnExpr) || /\b(?:url|src|image-set|expression|javascript|vbscript)\b/i.test(fnExpr)) {
        return "''";
      }
      tokens.push(fnExpr);
      i = paren.end;
      continue;
    }

    const wordMatch = trimmed.slice(i).match(/^[A-Za-z-]+/);
    if (wordMatch && CONTENT_KEYWORDS.has(wordMatch[0].toLowerCase())) {
      tokens.push(wordMatch[0]);
      i += wordMatch[0].length;
      continue;
    }

    return "''";
  }

  return tokens.length > 0 ? tokens.join(" ") : "''";
}

function sanitizeCardDeclarations(rawBody: string): string {
  const declarations = splitCssDeclarations(rawBody);
  const kept: string[] = [];

  for (const decl of declarations) {
    const trimmed = decl.trim();
    if (!trimmed) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) {
      continue;
    }

    const prop = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    const lowerProp = prop.toLowerCase();

    if (BLOCKED_THEME_TOKENS.has(lowerProp)) {
      continue;
    }

    if (lowerProp === "position" && /^fixed$/i.test(val)) {
      kept.push("position:absolute");
      continue;
    }

    if (lowerProp === "content") {
      kept.push(`content: ${sanitizeContentValue(val)}`);
      continue;
    }

    kept.push(`${prop}: ${val}`);
  }

  return kept.join("; ");
}

function transformRuleBodies(css: string, transformBody: (body: string, selector: string) => string): string {
  const rules = parseTopLevelCssRules(css);
  if (rules.length === 0) return css;

  const out: string[] = [];
  for (const rule of rules) {
    const prelude = rule.selector.trim();
    if (!prelude) continue;

    if (prelude.startsWith("@")) {
      const atMatch = prelude.match(/^@([a-zA-Z_-]+)/);
      const atName = atMatch?.[1]?.toLowerCase().replace(/^-[a-z0-9]+-/i, "") ?? "";
      if (atName === "font-face") {
        out.push(`${prelude} { ${transformBody(rule.body, prelude)} }`);
      } else {
        out.push(`${prelude} { ${transformRuleBodies(rule.body, transformBody)} }`);
      }
    } else {
      out.push(`${prelude} { ${transformBody(rule.body, prelude)} }`);
    }
  }
  return out.join("\n");
}

function sanitizeCardOnlyCss(css: string): string {
  let out = css;
  for (let pass = 0; pass < 5; pass += 1) {
    const prev = out;
    out = stripDangerousCss(out);
    out = stripBalancedCall(out, /^:has\s*\(/i, "");
    out = replaceOutsideStrings(out, (seg) => seg.replace(/position\s*:\s*fixed\b/gi, "position:absolute"));
    out = out.replace(/<\/style/gi, "");
    out = transformRuleBodies(out, (body) => sanitizeCardDeclarations(body));
    out = stripCssImportant(out);
    out = out.replace(/<\/style/gi, "");
    if (out === prev) break;
  }
  return out;
}

function fnv1aBase36(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '"' || ch === "'") {
      i = scanCssString(input, i).end;
      continue;
    }
    if (ch === "\\") {
      i += i + 1 < input.length ? 2 : 1;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }

  parts.push(input.slice(start));
  return parts;
}

function splitTopLevelWhitespaceTokens(input: string): string[] {
  const tokens: string[] = [];
  let start = -1;
  let parenDepth = 0;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '"' || ch === "'") {
      if (start === -1) start = i;
      i = scanCssString(input, i).end;
      continue;
    }
    if (ch === "(") {
      if (start === -1) start = i;
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      i += 1;
      continue;
    }
    if (/\s/.test(ch) && parenDepth === 0) {
      if (start !== -1) {
        tokens.push(input.slice(start, i));
        start = -1;
      }
      i += 1;
      continue;
    }
    if (start === -1) start = i;
    i += 1;
  }

  if (start !== -1) {
    tokens.push(input.slice(start));
  }
  return tokens;
}

function namespaceAnimationIdentifier(token: string): string {
  if (!/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(token)) return token;
  if (token.startsWith("mc-") || token.startsWith("--")) return token;
  if (ANIMATION_KEYWORDS.has(token.toLowerCase())) return token;
  return `mc-${token}`;
}

function rewriteAnimationDeclarations(body: string): string {
  const declarations = splitCssDeclarations(body);
  const out: string[] = [];

  for (const decl of declarations) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const prop = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    const normalizedProp = prop.toLowerCase().replace(/^-[a-z0-9]+-/i, "");

    if (normalizedProp === "animation-name") {
      const rewritten = splitTopLevelCommas(val)
        .map((item) => namespaceAnimationIdentifier(item.trim()))
        .join(", ");
      out.push(`${prop}: ${rewritten}`);
    } else if (normalizedProp === "animation") {
      const rewritten = splitTopLevelCommas(val)
        .map((item) =>
          splitTopLevelWhitespaceTokens(item)
            .map((token) => namespaceAnimationIdentifier(token))
            .join(" "),
        )
        .join(", ");
      out.push(`${prop}: ${rewritten}`);
    } else {
      out.push(`${prop}: ${val}`);
    }
  }

  return out.join("; ");
}

function normalizeFontFamilyName(raw: string): string {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return decodeCssEscapes(trimmed.slice(1, -1)).trim();
  }
  return trimmed.replace(/\s+/g, " ");
}

function rewriteFontFamilyList(value: string, fontMap: ReadonlyMap<string, string>): string {
  return splitTopLevelCommas(value)
    .map((item) => {
      const trimmed = item.trim();
      const normalized = normalizeFontFamilyName(trimmed).toLowerCase();
      const replacement = fontMap.get(normalized);
      return replacement ? `"${replacement}"` : trimmed;
    })
    .join(", ");
}

function rewriteFontShorthand(value: string, fontMap: ReadonlyMap<string, string>): string {
  let out = value;
  for (const [origLower, namespaced] of fontMap.entries()) {
    const escaped = origLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const quotedRe = new RegExp(`(["'])${escaped}\\1`, "gi");
    out = out.replace(quotedRe, `"${namespaced}"`);
    const bareRe = new RegExp(`(^|[\\s,])${escaped}(?=$|[\\s,;])`, "gi");
    out = out.replace(bareRe, `$1"${namespaced}"`);
  }
  return out;
}

function rewriteFontReferencesInBody(body: string, fontMap: ReadonlyMap<string, string>): string {
  if (fontMap.size === 0) return body;
  const declarations = splitCssDeclarations(body);
  const out: string[] = [];

  for (const decl of declarations) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const prop = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    const lowerProp = prop.toLowerCase();

    if (lowerProp === "font-family") {
      out.push(`${prop}: ${rewriteFontFamilyList(val, fontMap)}`);
    } else if (lowerProp === "font") {
      out.push(`${prop}: ${rewriteFontShorthand(val, fontMap)}`);
    } else {
      out.push(`${prop}: ${val}`);
    }
  }

  return out.join("; ");
}

function namespaceFontsInRules(
  rules: ParsedCssRule[],
  salt: string,
): { rules: ParsedCssRule[]; fontMap: Map<string, string> } {
  const fontMap = new Map<string, string>();

  const registerFontFace = (rule: ParsedCssRule): ParsedCssRule => {
    const decls = splitCssDeclarations(rule.body);
    const updatedDecls: string[] = [];

    for (const decl of decls) {
      const trimmed = decl.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;

      const prop = trimmed.slice(0, colonIdx).trim();
      const val = trimmed.slice(colonIdx + 1).trim();

      if (prop.toLowerCase() === "font-family") {
        const rawName = normalizeFontFamilyName(val);
        const sanitized = rawName.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "custom";
        const namespaced = `mc-font-${sanitized}-${salt}`;
        if (rawName) {
          fontMap.set(rawName.toLowerCase(), namespaced);
        }
        updatedDecls.push(`font-family: "${namespaced}"`);
      } else {
        updatedDecls.push(`${prop}: ${val}`);
      }
    }

    return { selector: rule.selector, body: updatedDecls.join("; ") };
  };

  const firstPass = rules.map((rule) => {
    if (/^@font-face\b/i.test(rule.selector.trim())) {
      return registerFontFace(rule);
    }
    return rule;
  });

  return { rules: firstPass, fontMap };
}

function scopeSingleSelector(rawSelector: string, scopeSelector: string): string {
  const sel = rawSelector.trim();
  if (!sel) return "";

  if (/^(?::root|html|body)$/i.test(sel)) {
    return scopeSelector;
  }

  if (/^(?::root|html|body)(?=$|[\s>+~.#[:])/i.test(sel)) {
    return sel.replace(/^(?::root|html|body)(?:\s+(?:html|body))?(?=$|[\s>+~.#[:])/i, scopeSelector);
  }

  if (/^\[data-card-css\]$/i.test(sel)) {
    return scopeSelector;
  }

  if (/^\[data-card-css\](?=\s)/i.test(sel)) {
    return sel.replace(/^\[data-card-css\]/i, scopeSelector);
  }

  if (/^\[data-card-css\](?=[:[.])/i.test(sel) && scopeSelector.includes("[data-card-css=")) {
    return sel.replace(/^\[data-card-css\]/i, scopeSelector);
  }

  if (sel === scopeSelector || (sel.startsWith(scopeSelector) && /[\s>+~.#[:]/.test(sel[scopeSelector.length] ?? ""))) {
    return sel;
  }

  return `${scopeSelector} ${sel}`;
}

function scopeSelectorList(selectorList: string, scopeSelector: string): string {
  return splitTopLevelCommas(selectorList)
    .map((part) => scopeSingleSelector(part, scopeSelector))
    .filter(Boolean)
    .join(", ");
}

function namespaceKeyframesPrelude(prelude: string): string {
  return prelude.replace(
    /^(@(?:-[a-z0-9]+-)?keyframes\s+)(["']?)([^\s{"']+)\2/i,
    (_m, prefix: string, _q: string, name: string) => {
      const namespaced = name.startsWith("mc-") ? name : `mc-${name}`;
      return `${prefix}${namespaced}`;
    },
  );
}

function scopeParsedRules(
  rules: readonly ParsedCssRule[],
  scopeSelector: string,
  fontMap: ReadonlyMap<string, string>,
): string {
  const out: string[] = [];

  for (const rule of rules) {
    const prelude = rule.selector.trim();
    if (!prelude) continue;

    if (prelude.startsWith("@")) {
      const atMatch = prelude.match(/^@([a-zA-Z_-]+)/);
      const atName = atMatch?.[1]?.toLowerCase().replace(/^-[a-z0-9]+-/i, "") ?? "";

      if (atName === "keyframes") {
        const namespacedPrelude = namespaceKeyframesPrelude(prelude);
        const stops = parseTopLevelCssRules(rule.body)
          .map((stop) => {
            const body = rewriteFontReferencesInBody(rewriteAnimationDeclarations(stop.body), fontMap);
            return body ? `${stop.selector.trim()} { ${body} }` : "";
          })
          .filter(Boolean);
        if (stops.length > 0) {
          out.push(`${namespacedPrelude} { ${stops.join(" ")} }`);
        }
        continue;
      }

      if (atName === "font-face") {
        if (rule.body.trim()) {
          out.push(`${prelude} { ${rule.body.trim()} }`);
        }
        continue;
      }

      const nested = scopeParsedRules(parseTopLevelCssRules(rule.body), scopeSelector, fontMap);
      if (nested) {
        out.push(`${prelude} { ${nested} }`);
      }
      continue;
    }

    const body = rewriteFontReferencesInBody(rewriteAnimationDeclarations(rule.body), fontMap);
    if (!body) continue;

    const scopedSel = scopeSelectorList(prelude, scopeSelector);
    if (!scopedSel) continue;

    out.push(`${scopedSel} { ${body} }`);
  }

  return out.join("\n");
}

export function scopeChatCss(css: string, scopeSelector: string): string {
  if (!css || !css.trim()) return "";

  const sanitized = sanitizeCardOnlyCss(css);
  if (!sanitized.trim()) return "";

  const salt = fnv1aBase36(`${scopeSelector}\0${css}`);
  const topRules = parseTopLevelCssRules(sanitized);
  const { rules: fontNamespacedRules, fontMap } = namespaceFontsInRules(topRules, salt);
  const scoped = scopeParsedRules(fontNamespacedRules, scopeSelector, fontMap);
  return scoped.replace(/<\/style/gi, "").trim();
}
