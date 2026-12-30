export interface InlineThinkingPart {
  type: "thinking" | "content";
  text: string;
}

export interface CustomThinkingTagPair {
  open: string;
  close: string;
}

export interface InlineThinkingStreamParserOptions {
  customThinkingTags?: unknown;
}

const MAX_CUSTOM_THINKING_TAGS = 20;

const BUILTIN_TAG_NAMES = ["thinking", "thoughts", "thought", "reasoning", "reason", "think"] as const;

const BUILTIN_XML_OPENS = BUILTIN_TAG_NAMES.map((tag) => `<${tag}>`);
const BUILTIN_XML_CLOSES = BUILTIN_TAG_NAMES.map((tag) => `</${tag}>`);

const BUILTIN_PIPE_OPENS = BUILTIN_TAG_NAMES.map((tag) => `<|${tag}|>`);
const BUILTIN_PIPE_CLOSES = BUILTIN_TAG_NAMES.map((tag) => `<|/${tag}|>`);

const BUILTIN_CHANNEL_OPEN = "<|channel>thought";
const BUILTIN_CHANNEL_CLOSE = "<channel|>";

const BUILTIN_BRACKET_COLON_OPENS = BUILTIN_TAG_NAMES.map((tag) => `[${tag}:`);
const BUILTIN_BRACKET_PAIR_OPENS = BUILTIN_TAG_NAMES.map((tag) => `[${tag}]`);
const BUILTIN_BRACKET_PAIR_CLOSES = BUILTIN_TAG_NAMES.map((tag) => `[/${tag}]`);

function readFirstNonEmptyString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return "";
}

export function normalizeCustomThinkingTags(value: unknown): CustomThinkingTagPair[] {
  if (!Array.isArray(value)) return [];

  const pairs: CustomThinkingTagPair[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    let open = "";
    let close = "";

    if (Array.isArray(item)) {
      if (item.length >= 2 && typeof item[0] === "string" && typeof item[1] === "string") {
        open = item[0].trim();
        close = item[1].trim();
      }
    } else if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      open = readFirstNonEmptyString(record, ["open", "openingTag", "openTag", "start", "startTag"]);
      close = readFirstNonEmptyString(record, ["close", "closingTag", "closeTag", "end", "endTag"]);
    }

    if (!open || !close) continue;

    const dedupeKey = `${open}\u0000${close}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    pairs.push({ open, close });

    if (pairs.length >= MAX_CUSTOM_THINKING_TAGS) break;
  }

  return pairs;
}

type ThinkingMode =
  | { kind: "xml" }
  | { kind: "pipe" }
  | { kind: "channel" }
  | { kind: "bracket_pair" }
  | { kind: "bracket_colon" }
  | { kind: "custom"; closeLower: string };

interface TokenRule {
  tokenLower: string;
  action: { type: "open"; mode: ThinkingMode } | { type: "orphan_close" };
}

function sortRulesLongestFirst(rules: TokenRule[]): TokenRule[] {
  return [...rules].sort((a, b) => b.tokenLower.length - a.tokenLower.length);
}

function sortStringsLongestFirst(tokens: readonly string[]): string[] {
  return [...tokens].sort((a, b) => b.length - a.length);
}

const BUILTIN_XML_CLOSES_SORTED = sortStringsLongestFirst(BUILTIN_XML_CLOSES);
const BUILTIN_PIPE_CLOSES_SORTED = sortStringsLongestFirst(BUILTIN_PIPE_CLOSES);
const BUILTIN_BRACKET_PAIR_CLOSES_SORTED = sortStringsLongestFirst(BUILTIN_BRACKET_PAIR_CLOSES);

function closeTokensForMode(mode: ThinkingMode): readonly string[] {
  switch (mode.kind) {
    case "xml":
      return BUILTIN_XML_CLOSES_SORTED;
    case "pipe":
      return BUILTIN_PIPE_CLOSES_SORTED;
    case "channel":
      return [BUILTIN_CHANNEL_CLOSE];
    case "bracket_pair":
      return BUILTIN_BRACKET_PAIR_CLOSES_SORTED;
    case "bracket_colon":
      return ["]"];
    case "custom":
      return [mode.closeLower];
  }
}

function buildContentRules(customTags: readonly CustomThinkingTagPair[]): {
  leadingRules: TokenRule[];
  nonLeadingRules: TokenRule[];
} {
  const alwaysActive: TokenRule[] = [];

  for (const pair of customTags) {
    const openLower = pair.open.toLowerCase();
    const closeLower = pair.close.toLowerCase();
    alwaysActive.push({
      tokenLower: openLower,
      action: { type: "open", mode: { kind: "custom", closeLower } },
    });
    if (closeLower !== openLower) {
      alwaysActive.push({
        tokenLower: closeLower,
        action: { type: "orphan_close" },
      });
    }
  }

  for (const token of BUILTIN_XML_OPENS) {
    alwaysActive.push({ tokenLower: token, action: { type: "open", mode: { kind: "xml" } } });
  }
  for (const token of BUILTIN_XML_CLOSES) {
    alwaysActive.push({ tokenLower: token, action: { type: "orphan_close" } });
  }

  for (const token of BUILTIN_PIPE_OPENS) {
    alwaysActive.push({ tokenLower: token, action: { type: "open", mode: { kind: "pipe" } } });
  }
  for (const token of BUILTIN_PIPE_CLOSES) {
    alwaysActive.push({ tokenLower: token, action: { type: "orphan_close" } });
  }

  alwaysActive.push({ tokenLower: BUILTIN_CHANNEL_OPEN, action: { type: "open", mode: { kind: "channel" } } });
  alwaysActive.push({ tokenLower: BUILTIN_CHANNEL_CLOSE, action: { type: "orphan_close" } });

  for (const token of BUILTIN_BRACKET_COLON_OPENS) {
    alwaysActive.push({ tokenLower: token, action: { type: "open", mode: { kind: "bracket_colon" } } });
  }

  const leadingOnly: TokenRule[] = [];
  for (const token of BUILTIN_BRACKET_PAIR_OPENS) {
    leadingOnly.push({ tokenLower: token, action: { type: "open", mode: { kind: "bracket_pair" } } });
  }
  for (const token of BUILTIN_BRACKET_PAIR_CLOSES) {
    leadingOnly.push({ tokenLower: token, action: { type: "orphan_close" } });
  }

  return {
    leadingRules: sortRulesLongestFirst([...alwaysActive, ...leadingOnly]),
    nonLeadingRules: sortRulesLongestFirst(alwaysActive),
  };
}

function findNextCloseOrPartial(
  lower: string,
  closeTokens: readonly string[],
): { kind: "match"; index: number; length: number } | { kind: "partial"; index: number } | null {
  let earliestMatchIndex = -1;
  let earliestMatchLength = 0;

  for (const token of closeTokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (earliestMatchIndex === -1 || idx < earliestMatchIndex)) {
      earliestMatchIndex = idx;
      earliestMatchLength = token.length;
    }
  }

  if (earliestMatchIndex !== -1) {
    return { kind: "match", index: earliestMatchIndex, length: earliestMatchLength };
  }

  let maxPrefixLen = 0;
  for (const token of closeTokens) {
    const limit = Math.min(token.length - 1, lower.length);
    for (let len = limit; len > maxPrefixLen; len -= 1) {
      if (lower.endsWith(token.slice(0, len))) {
        maxPrefixLen = len;
        break;
      }
    }
  }

  if (maxPrefixLen > 0) {
    return { kind: "partial", index: lower.length - maxPrefixLen };
  }

  return null;
}

function findNextRuleOrPartial(
  lower: string,
  rules: readonly TokenRule[],
): { kind: "match"; index: number; rule: TokenRule } | { kind: "partial"; index: number } | null {
  let earliestMatchIndex = -1;
  let earliestMatchRule: TokenRule | null = null;

  for (const rule of rules) {
    const idx = lower.indexOf(rule.tokenLower);
    if (
      idx !== -1 &&
      (earliestMatchIndex === -1 ||
        idx < earliestMatchIndex ||
        (idx === earliestMatchIndex && rule.tokenLower.length > (earliestMatchRule?.tokenLower.length ?? 0)))
    ) {
      earliestMatchIndex = idx;
      earliestMatchRule = rule;
    }
  }

  if (earliestMatchIndex !== -1 && earliestMatchRule) {
    return { kind: "match", index: earliestMatchIndex, rule: earliestMatchRule };
  }

  let maxPrefixLen = 0;
  for (const rule of rules) {
    const token = rule.tokenLower;
    const limit = Math.min(token.length - 1, lower.length);
    for (let len = limit; len > maxPrefixLen; len -= 1) {
      if (lower.endsWith(token.slice(0, len))) {
        maxPrefixLen = len;
        break;
      }
    }
  }

  if (maxPrefixLen > 0) {
    return { kind: "partial", index: lower.length - maxPrefixLen };
  }

  return null;
}

export function createInlineThinkingStreamParser(options?: InlineThinkingStreamParserOptions): {
  push(chunk: string): InlineThinkingPart[];
  flush(): InlineThinkingPart[];
} {
  const customTags = normalizeCustomThinkingTags(options?.customThinkingTags);
  const { leadingRules, nonLeadingRules } = buildContentRules(customTags);

  let buffer = "";
  let activeMode: ThinkingMode | null = null;
  let skipLeadingColonSpace = false;
  let inLeadingZone = true;

  const appendPart = (parts: InlineThinkingPart[], type: InlineThinkingPart["type"], text: string) => {
    if (!text) return;
    if (type === "content" && /\S/.test(text)) {
      inLeadingZone = false;
    }
    const previous = parts[parts.length - 1];
    if (previous && previous.type === type) {
      previous.text += text;
    } else {
      parts.push({ type, text });
    }
  };

  return {
    push(chunk: string): InlineThinkingPart[] {
      if (!chunk) return [];
      buffer += chunk;
      const parts: InlineThinkingPart[] = [];

      while (buffer.length > 0) {
        if (activeMode !== null) {
          if (skipLeadingColonSpace) {
            const stripped = buffer.replace(/^[ \t]+/, "");
            if (stripped.length === 0) {
              buffer = "";
              break;
            }
            buffer = stripped;
            skipLeadingColonSpace = false;
          }

          const lower = buffer.toLowerCase();
          const closeTokens = closeTokensForMode(activeMode);
          const found = findNextCloseOrPartial(lower, closeTokens);

          if (!found) {
            appendPart(parts, "thinking", buffer);
            buffer = "";
            break;
          }

          if (found.kind === "match") {
            if (found.index > 0) {
              appendPart(parts, "thinking", buffer.slice(0, found.index));
            }
            buffer = buffer.slice(found.index + found.length);
            activeMode = null;
            skipLeadingColonSpace = false;
            continue;
          }

          if (found.index > 0) {
            appendPart(parts, "thinking", buffer.slice(0, found.index));
            buffer = buffer.slice(found.index);
          }
          break;
        }

        const rules = inLeadingZone ? leadingRules : nonLeadingRules;
        const lower = buffer.toLowerCase();
        const found = findNextRuleOrPartial(lower, rules);

        if (!found) {
          appendPart(parts, "content", buffer);
          buffer = "";
          break;
        }

        if (found.kind === "match") {
          if (found.index > 0) {
            const before = buffer.slice(0, found.index);
            const wasLeading = inLeadingZone;
            appendPart(parts, "content", before);
            buffer = buffer.slice(found.index);
            if (wasLeading && !inLeadingZone) {
              // Leading zone ended right before this candidate token; re-evaluate with non-leading rules.
              continue;
            }
          }

          buffer = buffer.slice(found.rule.tokenLower.length);
          if (found.rule.action.type === "open") {
            activeMode = found.rule.action.mode;
            skipLeadingColonSpace = activeMode.kind === "bracket_colon";
          }
          continue;
        }

        if (found.index > 0) {
          const before = buffer.slice(0, found.index);
          const wasLeading = inLeadingZone;
          appendPart(parts, "content", before);
          buffer = buffer.slice(found.index);
          if (wasLeading && !inLeadingZone) {
            // Re-evaluate trailing fragment now that leading-only rules no longer apply.
            continue;
          }
        }
        break;
      }

      return parts;
    },

    flush(): InlineThinkingPart[] {
      if (!buffer) return [];
      const parts: InlineThinkingPart[] = [];
      appendPart(parts, activeMode !== null ? "thinking" : "content", buffer);
      buffer = "";
      skipLeadingColonSpace = false;
      return parts;
    },
  };
}

function matchLeadingOpenToken(
  lower: string,
  offset: number,
  openRules: readonly { tokenLower: string; mode: ThinkingMode }[],
): { tokenLength: number; mode: ThinkingMode } | null {
  for (const rule of openRules) {
    if (lower.startsWith(rule.tokenLower, offset)) {
      return { tokenLength: rule.tokenLower.length, mode: rule.mode };
    }
  }
  return null;
}

function findEarliestCloseIndex(
  lower: string,
  fromOffset: number,
  closeTokens: readonly string[],
): { index: number; length: number } | null {
  let bestIndex = -1;
  let bestLength = 0;

  for (const token of closeTokens) {
    const idx = lower.indexOf(token, fromOffset);
    if (idx !== -1 && (bestIndex === -1 || idx < bestIndex || (idx === bestIndex && token.length > bestLength))) {
      bestIndex = idx;
      bestLength = token.length;
    }
  }

  return bestIndex !== -1 ? { index: bestIndex, length: bestLength } : null;
}

export function extractLeadingThinkingBlocks(
  text: string,
  customThinkingTags?: unknown,
): { cleanText: string; leadingThinking: string } {
  if (!text) return { cleanText: "", leadingThinking: "" };

  const customTags = normalizeCustomThinkingTags(customThinkingTags);
  const openRules: Array<{ tokenLower: string; mode: ThinkingMode }> = [];

  for (const pair of customTags) {
    openRules.push({
      tokenLower: pair.open.toLowerCase(),
      mode: { kind: "custom", closeLower: pair.close.toLowerCase() },
    });
  }
  for (const token of BUILTIN_XML_OPENS) {
    openRules.push({ tokenLower: token, mode: { kind: "xml" } });
  }
  for (const token of BUILTIN_PIPE_OPENS) {
    openRules.push({ tokenLower: token, mode: { kind: "pipe" } });
  }
  openRules.push({ tokenLower: BUILTIN_CHANNEL_OPEN, mode: { kind: "channel" } });
  for (const token of BUILTIN_BRACKET_COLON_OPENS) {
    openRules.push({ tokenLower: token, mode: { kind: "bracket_colon" } });
  }
  for (const token of BUILTIN_BRACKET_PAIR_OPENS) {
    openRules.push({ tokenLower: token, mode: { kind: "bracket_pair" } });
  }
  openRules.sort((a, b) => b.tokenLower.length - a.tokenLower.length);

  const lower = text.toLowerCase();
  let cursor = 0;

  while (cursor < text.length) {
    let scanPos = cursor;
    while (scanPos < text.length && /\s/.test(text[scanPos]!)) {
      scanPos += 1;
    }

    const openMatch = matchLeadingOpenToken(lower, scanPos, openRules);
    if (!openMatch) break;

    const closeTokens = closeTokensForMode(openMatch.mode);
    const closeMatch = findEarliestCloseIndex(lower, scanPos + openMatch.tokenLength, closeTokens);
    if (!closeMatch) break;

    cursor = closeMatch.index + closeMatch.length;
  }

  if (cursor === 0) {
    return { cleanText: text, leadingThinking: "" };
  }

  return {
    cleanText: text.slice(cursor),
    leadingThinking: text.slice(0, cursor).trim(),
  };
}
