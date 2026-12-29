import { createElement, Fragment, type ReactNode } from "react";
import DOMPurify from "dompurify";
import {
  canonicalizeKeywordEscapes,
  parseTopLevelCssRules,
  sanitizeCssUrlFunctions,
  splitCssDeclarations,
  stripCssAtRuleStatements,
  stripCssComments,
  stripCssImportant,
} from "../../../../../../shared/lib/chat-css";
import { formatTextQuotes, type QuoteFormat } from "../../../../../../shared/lib/dialogue-quotes";
import {
  applyInlineMarkdown,
  applyInlineMarkdownHTML,
  renderMarkdownBlocks,
  stabilizeStreamingMarkdown,
} from "../../../../../../shared/lib/markdown";
import { cn } from "../../../../../../shared/lib/utils";

export const IMAGE_URL_RE = /^https?:\/\/\S+\.(?:gif|png|jpe?g|webp)(?:\?[^\s]*)?$/i;

const MEANINGFUL_HTML_TAG_RE =
  /<(?:div|span|style|table|p|br|img|a|ul|ol|li|h[1-6]|em|strong|b|i|pre|code|section|article|header|footer|nav|button|input|form|label|select|option|textarea|canvas|svg|video|audio|source|iframe|hr|blockquote|details|summary|figure|figcaption|main|aside|mark|small|sub|sup|del|ins|abbr|time|progress|meter|output|dialog|template|slot|ruby|rt|rp|bdi|bdo|wbr|area|map|track|embed|object|param|picture|portal|datalist|fieldset|legend|optgroup|caption|col|colgroup|thead|tbody|tfoot|th|td|dl|dt|dd|kbd|samp|var|cite|dfn|q|s|u|font|center)(?=[\s/>])/i;

const ALLOWED_TAGS = [
  "a",
  "abbr",
  "aside",
  "b",
  "bdi",
  "bdo",
  "blockquote",
  "br",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "details",
  "dfn",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "font",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "main",
  "mark",
  "nav",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "section",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var",
];

const BASE_ALLOWED_ATTR = [
  "alt",
  "class",
  "color",
  "colspan",
  "data-spk",
  "decoding",
  "href",
  "id",
  "loading",
  "rel",
  "rowspan",
  "src",
  "target",
  "title",
];

const FORBID_TAGS = ["animate", "embed", "foreignObject", "iframe", "math", "object", "script", "svg", "style"];
const FORBID_ATTR = ["onerror", "onload", "onclick", "srcdoc"];

const BLOCKED_CSS_PROPERTIES = new Set([
  "all",
  "backdrop-filter",
  "behavior",
  "binding",
  "bottom",
  "clip-path",
  "contain",
  "content",
  "filter",
  "left",
  "perspective",
  "position",
  "right",
  "rotate",
  "scale",
  "top",
  "translate",
  "z-index",
]);

const SIZE_PROPERTIES = new Set(["width", "height", "min-width", "min-height", "max-width", "max-height"]);

const ALLOWED_CSS_URI_RE = /^(?:data:image\/|https?:\/\/)/i;
const DANGEROUS_VALUE_RE = /expression\s*\(|javascript\s*:|vbscript\s*:/i;
const VIEWPORT_UNIT_RE = /(?:^|[^\w-])\d*\.?\d+\s*(?:vh|vw|vmin|vmax|dvh|dvw|lvh|lvw|svh|svw)\b/i;
const RUNAWAY_PX_RE = /\b\d{5,}\s*px\b/i;
const BLOCKED_URL_SENTINEL = "__MARI_BLOCKED_CSS_URL__";

const CONTAINER_AT_RULES = new Set(["media", "supports", "container", "layer"]);

function isAllowedChatCssUri(uri: string): boolean {
  return ALLOWED_CSS_URI_RE.test(uri.trim());
}

function isBlockedCssProperty(normalizedProp: string): boolean {
  if (BLOCKED_CSS_PROPERTIES.has(normalizedProp)) return true;
  if (
    normalizedProp === "animation" ||
    normalizedProp.startsWith("animation-") ||
    normalizedProp === "inset" ||
    normalizedProp.startsWith("inset-") ||
    normalizedProp === "transform" ||
    normalizedProp.startsWith("transform-")
  ) {
    return true;
  }
  return false;
}

function sanitizeChatStyleDeclarations(rawDeclarations: string): string {
  const cleaned = stripCssImportant(canonicalizeKeywordEscapes(stripCssComments(rawDeclarations)));
  const declarations = splitCssDeclarations(cleaned);
  const safeDeclarations: string[] = [];

  for (const declaration of declarations) {
    const colonIdx = declaration.indexOf(":");
    if (colonIdx === -1) continue;

    const rawProp = declaration.slice(0, colonIdx).trim();
    const rawVal = declaration.slice(colonIdx + 1).trim();
    if (!rawProp || !rawVal) continue;

    const normalizedProp = rawProp.toLowerCase().replace(/^-[a-z0-9]+-/i, "");
    if (!normalizedProp || isBlockedCssProperty(normalizedProp)) continue;

    if (DANGEROUS_VALUE_RE.test(rawVal)) continue;

    if (SIZE_PROPERTIES.has(normalizedProp)) {
      if (VIEWPORT_UNIT_RE.test(rawVal) || RUNAWAY_PX_RE.test(rawVal)) continue;
    }

    const urlChecked = sanitizeCssUrlFunctions(rawVal, isAllowedChatCssUri, BLOCKED_URL_SENTINEL);
    if (urlChecked.includes(BLOCKED_URL_SENTINEL) || urlChecked.includes('"about:invalid"')) continue;

    safeDeclarations.push(`${rawProp}: ${urlChecked}`);
  }

  return safeDeclarations.join("; ");
}

let domPurifyHookRegistered = false;

function ensureDomPurifyHooks(): void {
  if (domPurifyHookRegistered) return;
  domPurifyHookRegistered = true;

  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.hasAttribute("target")) {
      node.setAttribute("rel", "noopener noreferrer");
    }

    if (node.hasAttribute("style")) {
      const rawStyle = node.getAttribute("style") ?? "";
      const sanitizedStyle = sanitizeChatStyleDeclarations(rawStyle);
      if (sanitizedStyle) {
        node.setAttribute("style", sanitizedStyle);
      } else {
        node.removeAttribute("style");
      }
    }
  });
}

function sanitizeChatHtml(html: string, allowStyle: boolean): string {
  ensureDomPurifyHooks();
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: allowStyle ? [...BASE_ALLOWED_ATTR, "style"] : BASE_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_TAGS,
    FORBID_ATTR,
  });
}

function scopeSingleSelector(selector: string, scopeSelector: string): string {
  const trimmed = selector.trim();
  if (!trimmed) return "";
  if (/^(?:from|to|\d+(?:\.\d+)?%)$/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith(scopeSelector)) return trimmed;

  if (/(?:^|[\s>+~])(?::root|html|body)(?=$|[\s>+~.#[:])/i.test(trimmed)) {
    return trimmed.replace(/(^|[\s>+~])(?::root|html|body)(?=$|[\s>+~.#[:])/gi, `$1${scopeSelector}`);
  }

  return `${scopeSelector} ${trimmed}`;
}

function scopeSelectorList(selectorList: string, scopeSelector: string): string {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i]!;
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      const scoped = scopeSingleSelector(selectorList.slice(start, i), scopeSelector);
      if (scoped) parts.push(scoped);
      start = i + 1;
    }
  }

  const trailing = scopeSingleSelector(selectorList.slice(start), scopeSelector);
  if (trailing) parts.push(trailing);
  return parts.join(", ");
}

function sanitizeAndScopeCssRules(css: string, scopeSelector: string): string {
  const rules = parseTopLevelCssRules(css);
  const output: string[] = [];

  for (const rule of rules) {
    const prelude = rule.selector.trim();
    if (!prelude) continue;

    if (prelude.startsWith("@")) {
      const atMatch = prelude.match(/^@([a-zA-Z_-]+)/);
      const atName = atMatch?.[1]?.toLowerCase() ?? "";
      const normalizedAtName = atName.replace(/^-[a-z0-9]+-/i, "");

      if (normalizedAtName === "keyframes") {
        const keyframeStops = parseTopLevelCssRules(rule.body);
        const safeStops: string[] = [];
        for (const stop of keyframeStops) {
          const safeDecls = sanitizeChatStyleDeclarations(stop.body);
          if (safeDecls) {
            safeStops.push(`${stop.selector.trim()} { ${safeDecls} }`);
          }
        }
        if (safeStops.length > 0) {
          output.push(`${prelude} { ${safeStops.join(" ")} }`);
        }
      } else if (CONTAINER_AT_RULES.has(normalizedAtName)) {
        const scopedInner = sanitizeAndScopeCssRules(rule.body, scopeSelector);
        if (scopedInner) {
          output.push(`${prelude} { ${scopedInner} }`);
        }
      }
      continue;
    }

    const safeDecls = sanitizeChatStyleDeclarations(rule.body);
    if (!safeDecls) continue;

    const scopedSelector = scopeSelectorList(prelude, scopeSelector);
    if (!scopedSelector) continue;

    output.push(`${scopedSelector} { ${safeDecls} }`);
  }

  return output.join("\n");
}

function sanitizeAndScopeStyleBlocks(rawStyleBlocks: readonly string[], scopeClass: string): string {
  if (rawStyleBlocks.length === 0) return "";
  const scopeSelector = `.${scopeClass}`;

  let combined = rawStyleBlocks.join("\n");
  combined = stripCssComments(combined);
  combined = canonicalizeKeywordEscapes(combined);
  combined = combined.replace(/<\/?style\b[^>]*>/gi, "");
  combined = stripCssAtRuleStatements(combined, ["import", "namespace"]);
  combined = combined.replace(/expression\s*\([^)]*\)/gi, " ");
  combined = combined.replace(/javascript\s*:/gi, " ");
  combined = combined.replace(/vbscript\s*:/gi, " ");
  combined = combined.replace(/behavior\s*:[^;]*/gi, " ");
  combined = combined.replace(/-moz-binding\s*:[^;]*/gi, " ");
  combined = sanitizeCssUrlFunctions(combined, isAllowedChatCssUri, "url(about:invalid)");
  combined = stripCssImportant(combined);

  let scoped = sanitizeAndScopeCssRules(combined, scopeSelector);
  scoped = scoped.replace(/<\/style/gi, "");
  scoped = scoped.replace(/</g, "\\3c ");
  return scoped.trim();
}

function convertHtmlNewlines(html: string): string {
  const attrPlaceholders: string[] = [];
  const svgPlaceholders: string[] = [];

  let processed = html.replace(/<svg\b[\s\S]*?<\/svg>/gi, (match) => {
    const idx = svgPlaceholders.push(match) - 1;
    return `__MARI_SVG_PLACEHOLDER_${idx}__`;
  });

  processed = processed.replace(/=\s*(?:"[^"]*"|'[^']*')/g, (match) => {
    if (!match.includes("\n") && !match.includes("\r")) return match;
    const idx = attrPlaceholders.push(match) - 1;
    return `__MARI_ATTR_PLACEHOLDER_${idx}__`;
  });

  processed = processed.replace(/>\s*\r?\n\s*</g, "><");
  processed = processed.replace(/\r?\n/g, '<br style="display:block;margin:0.2em 0">');

  processed = processed.replace(
    /__MARI_ATTR_PLACEHOLDER_(\d+)__/g,
    (_m, idx: string) => attrPlaceholders[Number(idx)] ?? "",
  );
  processed = processed.replace(
    /__MARI_SVG_PLACEHOLDER_(\d+)__/g,
    (_m, idx: string) => svgPlaceholders[Number(idx)] ?? "",
  );

  return processed;
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function convertMarkdownImagesToHtml(html: string): string {
  return html.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_m, alt: string, url: string) => {
    return `<img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(alt)}" loading="lazy" decoding="async">`;
  });
}

function convertStandaloneRulesToHr(html: string): string {
  return html.replace(
    /(^|<br\b[^>]*>)\s*(?:\*{3,}|-{3,})\s*(?=$|<br\b[^>]*>)/g,
    '$1<hr style="margin:0.75em 0;border:0;border-top:1px solid var(--border)">',
  );
}

export function hasMeaningfulHtmlTag(text: string): boolean {
  return MEANINGFUL_HTML_TAG_RE.test(text);
}

export function renderMessageContent(
  text: string,
  messageId: string,
  quoteFormat: QuoteFormat,
  isStreaming = false,
): ReactNode {
  const formatted = formatTextQuotes(text, quoteFormat);

  if (!MEANINGFUL_HTML_TAG_RE.test(formatted)) {
    const stabilized = isStreaming ? stabilizeStreamingMarkdown(formatted) : formatted;
    return renderMarkdownBlocks(stabilized, (segment, keyPrefix) => applyInlineMarkdown(segment, keyPrefix));
  }

  const rawStyleBlocks: string[] = [];
  const withoutStyles = formatted.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, cssBody: string) => {
    if (cssBody.trim()) rawStyleBlocks.push(cssBody);
    return "";
  });

  const withBreaks = convertHtmlNewlines(withoutStyles);
  const withImages = convertMarkdownImagesToHtml(withBreaks);
  const firstPass = sanitizeChatHtml(withImages, true);
  const withHr = convertStandaloneRulesToHr(firstPass);
  const withInlineMd = applyInlineMarkdownHTML(withHr);
  const finalHtml = sanitizeChatHtml(withInlineMd, true);

  const safeSuffix = messageId.replace(/[^a-zA-Z0-9_-]/g, "") || "content";
  const htmlScopeClass = `mari-html-message-${safeSuffix}`;
  const scopedCss = sanitizeAndScopeStyleBlocks(rawStyleBlocks, htmlScopeClass);

  return createElement(
    Fragment,
    null,
    scopedCss ? createElement("style", null, scopedCss) : null,
    createElement("div", {
      className: cn("max-w-full overflow-hidden", htmlScopeClass),
      style: { contain: "layout paint" },
      dangerouslySetInnerHTML: { __html: finalHtml },
    }),
  );
}
