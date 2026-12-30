import { createElement, Fragment, type ReactNode } from "react";

export interface MarkdownRenderOptions {
  blockExternalImages?: boolean;
}

const MAX_INLINE_DEPTH = 6;
const ESCAPABLE_MD_PUNCT = new Set([
  "\\",
  "*",
  "_",
  "~",
  "`",
  "=",
  "[",
  "]",
  "!",
  "#",
  ">",
  "-",
  "+",
  ".",
  "(",
  ")",
  "|",
]);
const WORD_CHAR_RE = /[A-Za-z0-9]/;
const IMAGE_RE = /^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/;
const LINK_RE = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/;
const STANDALONE_IMAGE_RE = /^\s*!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const HR_RE = /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const FENCE_OPEN_RE = /^(`{3,})\s*([A-Za-z0-9_+-]*)\s*$/;
const BLOCKQUOTE_RE = /^>\s?(.*)$/;
const TASK_ITEM_RE = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/;
const UL_ITEM_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_ITEM_RE = /^(\s*)(\d+)\.\s+(.*)$/;
const ESCAPED_BLOCK_RE = /^\\(#{1,6}\s|>|[-*+]\s|\d+\.\s|-{3,}|\*{3,}|_{3,}|`{3,})/;

function renderImageNode(
  alt: string,
  url: string,
  key: string,
  options: MarkdownRenderOptions | undefined,
  standalone: boolean,
): ReactNode {
  if (options?.blockExternalImages) {
    return (
      <a
        key={key}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-400 underline hover:text-blue-300"
      >
        {alt ? `[Image: ${alt}]` : "[External image]"}
      </a>
    );
  }
  return (
    <img
      key={key}
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={
        standalone ? "my-1 max-h-80 max-w-full rounded-lg" : "my-1 inline-block max-h-64 max-w-full rounded-lg"
      }
    />
  );
}

function unescapeMarkdownText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && i + 1 < text.length && ESCAPABLE_MD_PUNCT.has(text[i + 1]!)) {
      out += text[i + 1]!;
      i += 1;
    } else {
      out += text[i]!;
    }
  }
  return out;
}

function findClosingDelimiter(
  text: string,
  from: number,
  delimiter: string,
  requireNonWhitespaceBefore: boolean,
): number {
  let i = from;
  while (i <= text.length - delimiter.length) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const closeCode = text.indexOf("`", i + 1);
      if (closeCode !== -1) {
        i = closeCode + 1;
        continue;
      }
    }
    if (text.startsWith(delimiter, i)) {
      if (!requireNonWhitespaceBefore || (i > from && !/\s/.test(text[i - 1]!))) {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

function findClosingSingleAsterisk(text: string, from: number): number {
  let i = from;
  let inBold = false;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const closeCode = text.indexOf("`", i + 1);
      if (closeCode !== -1) {
        i = closeCode + 1;
        continue;
      }
    }
    if (ch === "*") {
      if (text.startsWith("***", i)) {
        if (inBold && i > from && !/\s/.test(text[i - 1]!)) {
          return i + 2;
        }
        i += 3;
        continue;
      }
      if (text.startsWith("**", i)) {
        inBold = !inBold;
        i += 2;
        continue;
      }
      if (!inBold && i > from && !/\s/.test(text[i - 1]!)) {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

function findClosingUnderscore(text: string, from: number, count: 1 | 2): number {
  const delim = count === 2 ? "__" : "_";
  let i = from;
  while (i <= text.length - count) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const closeCode = text.indexOf("`", i + 1);
      if (closeCode !== -1) {
        i = closeCode + 1;
        continue;
      }
    }
    if (text.startsWith(delim, i)) {
      const after = text[i + count];
      const isLongerRun = count === 1 && (text[i + 1] === "_" || (i > from && text[i - 1] === "_"));
      const followedByWord = after !== undefined && WORD_CHAR_RE.test(after);
      if (!isLongerRun && !followedByWord && i > from && !/\s/.test(text[i - 1]!)) {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

export function applyInlineMarkdown(
  text: string,
  keyPrefix: string,
  _depth = 0,
  options?: MarkdownRenderOptions,
): ReactNode[] {
  if (!text) return [];
  if (_depth >= MAX_INLINE_DEPTH) {
    return [unescapeMarkdownText(text)];
  }

  const nodes: ReactNode[] = [];
  let plain = "";
  let keyCounter = 0;

  const flushPlain = () => {
    if (plain) {
      nodes.push(plain);
      plain = "";
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;

    if (ch === "\\" && i + 1 < text.length && ESCAPABLE_MD_PUNCT.has(text[i + 1]!)) {
      plain += text[i + 1]!;
      i += 2;
      continue;
    }

    if (ch === "!") {
      const imgMatch = IMAGE_RE.exec(text.slice(i));
      if (imgMatch) {
        flushPlain();
        nodes.push(renderImageNode(imgMatch[1]!, imgMatch[2]!, `${keyPrefix}-img${keyCounter++}`, options, false));
        i += imgMatch[0].length;
        continue;
      }
    }

    if (ch === "[") {
      const linkMatch = LINK_RE.exec(text.slice(i));
      if (linkMatch) {
        flushPlain();
        const k = keyCounter++;
        nodes.push(
          <a
            key={`${keyPrefix}-a${k}`}
            href={linkMatch[2]!}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-400 underline hover:text-blue-300"
          >
            {applyInlineMarkdown(linkMatch[1]!, `${keyPrefix}-a${k}`, _depth + 1, options)}
          </a>,
        );
        i += linkMatch[0].length;
        continue;
      }
    }

    if (ch === "`") {
      const closeIdx = text.indexOf("`", i + 1);
      if (closeIdx > i + 1) {
        flushPlain();
        nodes.push(
          <code key={`${keyPrefix}-c${keyCounter++}`} className="mari-md-inline-code">
            {text.slice(i + 1, closeIdx)}
          </code>,
        );
        i = closeIdx + 1;
        continue;
      }
    }

    if (ch === "=" && text[i + 1] === "=") {
      const closeIdx = findClosingDelimiter(text, i + 2, "==", false);
      if (closeIdx > i + 2) {
        flushPlain();
        const k = keyCounter++;
        nodes.push(
          <mark key={`${keyPrefix}-m${k}`} className="mari-md-highlight">
            {applyInlineMarkdown(text.slice(i + 2, closeIdx), `${keyPrefix}-m${k}`, _depth + 1, options)}
          </mark>,
        );
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === "~" && text[i + 1] === "~") {
      const closeIdx = findClosingDelimiter(text, i + 2, "~~", false);
      if (closeIdx > i + 2) {
        flushPlain();
        const k = keyCounter++;
        nodes.push(
          <del key={`${keyPrefix}-d${k}`} className="mari-md-strikethrough">
            {applyInlineMarkdown(text.slice(i + 2, closeIdx), `${keyPrefix}-d${k}`, _depth + 1, options)}
          </del>,
        );
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === "*") {
      if (text.startsWith("***", i) && i + 3 < text.length && !/\s/.test(text[i + 3]!)) {
        const closeIdx = findClosingDelimiter(text, i + 3, "***", true);
        if (closeIdx > i + 3) {
          flushPlain();
          const k = keyCounter++;
          nodes.push(
            <strong key={`${keyPrefix}-bi${k}`}>
              <em>{applyInlineMarkdown(text.slice(i + 3, closeIdx), `${keyPrefix}-bi${k}`, _depth + 1, options)}</em>
            </strong>,
          );
          i = closeIdx + 3;
          continue;
        }
      }

      if (text.startsWith("**", i) && i + 2 < text.length && !/\s/.test(text[i + 2]!)) {
        const closeIdx = findClosingDelimiter(text, i + 2, "**", true);
        if (closeIdx > i + 2) {
          flushPlain();
          const k = keyCounter++;
          nodes.push(
            <strong key={`${keyPrefix}-b${k}`}>
              {applyInlineMarkdown(text.slice(i + 2, closeIdx), `${keyPrefix}-b${k}`, _depth + 1, options)}
            </strong>,
          );
          i = closeIdx + 2;
          continue;
        }
      }

      if (!text.startsWith("**", i) && i + 1 < text.length && !/\s/.test(text[i + 1]!)) {
        const closeIdx = findClosingSingleAsterisk(text, i + 1);
        if (closeIdx > i + 1) {
          flushPlain();
          const k = keyCounter++;
          nodes.push(
            <em key={`${keyPrefix}-i${k}`}>
              {applyInlineMarkdown(text.slice(i + 1, closeIdx), `${keyPrefix}-i${k}`, _depth + 1, options)}
            </em>,
          );
          i = closeIdx + 1;
          continue;
        }
      }
    }

    if (ch === "_") {
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const precededByWord = prevChar !== undefined && WORD_CHAR_RE.test(prevChar);

      if (text.startsWith("__", i) && !precededByWord && i + 2 < text.length && !/\s/.test(text[i + 2]!)) {
        const closeIdx = findClosingUnderscore(text, i + 2, 2);
        if (closeIdx > i + 2) {
          flushPlain();
          const k = keyCounter++;
          nodes.push(
            <em key={`${keyPrefix}-ui${k}`}>
              {applyInlineMarkdown(text.slice(i + 2, closeIdx), `${keyPrefix}-ui${k}`, _depth + 1, options)}
            </em>,
          );
          i = closeIdx + 2;
          continue;
        }
      }

      if (!text.startsWith("__", i) && !precededByWord && i + 1 < text.length && !/\s/.test(text[i + 1]!)) {
        const closeIdx = findClosingUnderscore(text, i + 1, 1);
        if (closeIdx > i + 1) {
          flushPlain();
          const k = keyCounter++;
          nodes.push(
            <em key={`${keyPrefix}-u${k}`}>
              {applyInlineMarkdown(text.slice(i + 1, closeIdx), `${keyPrefix}-u${k}`, _depth + 1, options)}
            </em>,
          );
          i = closeIdx + 1;
          continue;
        }
      }
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

type TableAlignment = "left" | "center" | "right" | undefined;

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i]!;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlignment[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableCells(line);
  if (cells.length === 0) return null;

  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-+:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) {
      alignments.push("center");
    } else if (right) {
      alignments.push("right");
    } else if (left) {
      alignments.push("left");
    } else {
      alignments.push(undefined);
    }
  }
  return alignments;
}

type ListKind = "task" | "ul" | "ol";

interface ParsedListItem {
  kind: ListKind;
  indent: number;
  content: string;
  checked?: boolean;
  orderNumber?: number;
}

function parseListLine(line: string): ParsedListItem | null {
  if (HR_RE.test(line.trim())) return null;

  const taskMatch = TASK_ITEM_RE.exec(line);
  if (taskMatch) {
    return {
      kind: "task",
      indent: taskMatch[1]!.length,
      checked: taskMatch[2]!.toLowerCase() === "x",
      content: taskMatch[3]!,
    };
  }

  const ulMatch = UL_ITEM_RE.exec(line);
  if (ulMatch) {
    return {
      kind: "ul",
      indent: ulMatch[1]!.length,
      content: ulMatch[2]!,
    };
  }

  const olMatch = OL_ITEM_RE.exec(line);
  if (olMatch) {
    return {
      kind: "ol",
      indent: olMatch[1]!.length,
      orderNumber: Number.parseInt(olMatch[2]!, 10),
      content: olMatch[3]!,
    };
  }

  return null;
}

function renderListItems(
  items: readonly ParsedListItem[],
  startIdx: number,
  baseIndent: number,
  listKind: ListKind,
  renderInline: (text: string, keyPrefix: string) => ReactNode[],
  keyPrefix: string,
): { node: ReactNode; nextIdx: number } {
  const renderedItems: ReactNode[] = [];
  let i = startIdx;
  const startNumber = listKind === "ol" ? (items[startIdx]?.orderNumber ?? 1) : 1;

  while (i < items.length) {
    const item = items[i]!;
    if (item.indent < baseIndent) break;
    if (item.indent === baseIndent && item.kind !== listKind) break;

    const itemKey = `${keyPrefix}-li${i}`;
    const children: ReactNode[] = [];

    if (item.kind === "task") {
      children.push(
        <input
          key={`${itemKey}-cb`}
          type="checkbox"
          checked={Boolean(item.checked)}
          readOnly
          className="mari-md-checkbox"
        />,
      );
      children.push(<span key={`${itemKey}-txt`}>{renderInline(item.content, `${itemKey}-in`)}</span>);
    } else {
      children.push(...renderInline(item.content, `${itemKey}-in`));
    }

    i += 1;
    while (i < items.length && items[i]!.indent >= baseIndent + 2) {
      const nested = renderListItems(items, i, items[i]!.indent, items[i]!.kind, renderInline, `${itemKey}-sub${i}`);
      children.push(nested.node);
      i = nested.nextIdx;
    }

    renderedItems.push(
      <li key={itemKey} className={item.kind === "task" ? "mari-md-task-item" : undefined}>
        {children}
      </li>,
    );
  }

  if (listKind === "ol") {
    return {
      node: (
        <ol key={keyPrefix} className="mari-md-ol" start={startNumber !== 1 ? startNumber : undefined}>
          {renderedItems}
        </ol>
      ),
      nextIdx: i,
    };
  }

  return {
    node: (
      <ul key={keyPrefix} className={listKind === "task" ? "mari-md-task-list" : "mari-md-ul"}>
        {renderedItems}
      </ul>
    ),
    nextIdx: i,
  };
}

export function renderMarkdownBlocks(
  text: string,
  renderInline?: (text: string, keyPrefix: string) => ReactNode[],
  keyBase = "md",
  options?: MarkdownRenderOptions,
): ReactNode[] {
  if (!text) return [];

  const inline = renderInline ?? ((segment: string, kp: string) => applyInlineMarkdown(segment, kp, 0, options));
  const lines = text.split("\n");
  const output: ReactNode[] = [];
  let blockKey = 0;
  let lastWasPlainLine = false;

  const pushPlainLine = (line: string, lineIdx: number) => {
    if (lastWasPlainLine) {
      output.push("\n");
    }
    const nodes = inline(line, `${keyBase}-p${lineIdx}`);
    if (nodes.length === 1) {
      output.push(<Fragment key={`${keyBase}-pl${lineIdx}`}>{nodes[0]}</Fragment>);
    } else if (nodes.length > 1) {
      output.push(<Fragment key={`${keyBase}-pl${lineIdx}`}>{nodes}</Fragment>);
    }
    lastWasPlainLine = true;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fenceTicks = fenceMatch[1]!;
      const lang = fenceMatch[2]!;
      const closeRe = new RegExp(`^\`{${fenceTicks.length},}\\s*$`);
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (closeRe.test(lines[j]!)) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const codeBody = lines.slice(i + 1, closeIdx).join("\n");
        output.push(
          <pre key={`${keyBase}-code${blockKey++}`} className="mari-md-codeblock">
            {lang ? <span className="mari-md-codeblock-lang">{lang}</span> : null}
            <code>{codeBody}</code>
          </pre>,
        );
        lastWasPlainLine = false;
        i = closeIdx + 1;
        continue;
      }
    }

    if (ESCAPED_BLOCK_RE.test(line)) {
      pushPlainLine(line.slice(1), i);
      i += 1;
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const headingTag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      const k = `${keyBase}-h${blockKey++}`;
      output.push(createElement(headingTag, { key: k, className: "mari-md-heading" }, inline(headingMatch[2]!, k)));
      lastWasPlainLine = false;
      i += 1;
      continue;
    }

    if (HR_RE.test(line.trim())) {
      output.push(<hr key={`${keyBase}-hr${blockKey++}`} className="my-2 border-0 border-t border-[var(--border)]" />);
      lastWasPlainLine = false;
      i += 1;
      continue;
    }

    const standaloneImgMatch = STANDALONE_IMAGE_RE.exec(line);
    if (standaloneImgMatch) {
      output.push(
        renderImageNode(standaloneImgMatch[1]!, standaloneImgMatch[2]!, `${keyBase}-img${blockKey++}`, options, true),
      );
      lastWasPlainLine = false;
      i += 1;
      continue;
    }

    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]!);
        if (!qm) break;
        quoteLines.push(qm[1]!);
        i += 1;
      }
      const k = `${keyBase}-bq${blockKey++}`;
      output.push(
        <blockquote key={k} className="mari-md-blockquote">
          {renderMarkdownBlocks(quoteLines.join("\n"), inline, k, options)}
        </blockquote>,
      );
      lastWasPlainLine = false;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length) {
      const alignments = parseTableSeparator(lines[i + 1]!);
      if (alignments) {
        const headers = splitTableCells(line);
        const rows: string[][] = [];
        let j = i + 2;
        while (j < lines.length && lines[j]!.trim() && lines[j]!.includes("|")) {
          rows.push(splitTableCells(lines[j]!));
          j += 1;
        }
        const k = `${keyBase}-tbl${blockKey++}`;
        output.push(
          <div key={k} className="mari-md-table-wrapper">
            <table className="mari-md-table">
              <thead>
                <tr>
                  {headers.map((cell, ci) => (
                    <th key={ci} style={alignments[ci] ? { textAlign: alignments[ci] } : undefined}>
                      {inline(cell, `${k}-th${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    {headers.map((_, ci) => (
                      <td key={ci} style={alignments[ci] ? { textAlign: alignments[ci] } : undefined}>
                        {inline(row[ci] ?? "", `${k}-td${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        lastWasPlainLine = false;
        i = j;
        continue;
      }
    }

    const firstListItem = parseListLine(line);
    if (firstListItem) {
      const listItems: ParsedListItem[] = [];
      let j = i;
      while (j < lines.length) {
        const parsed = parseListLine(lines[j]!);
        if (!parsed) break;
        listItems.push(parsed);
        j += 1;
      }

      let cursor = 0;
      while (cursor < listItems.length) {
        const current = listItems[cursor]!;
        const rendered = renderListItems(
          listItems,
          cursor,
          current.indent,
          current.kind,
          inline,
          `${keyBase}-lst${blockKey++}`,
        );
        output.push(rendered.node);
        cursor = rendered.nextIdx;
      }
      lastWasPlainLine = false;
      i = j;
      continue;
    }

    pushPlainLine(line, i);
    i += 1;
  }

  return output;
}

function transformHtmlTextSegments(html: string, transform: (textSegment: string) => string): string {
  const parts = html.split(/(<[^>]+>)/g);
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i]) {
      parts[i] = transform(parts[i]!);
    }
  }
  return parts.join("");
}

export function applyInlineMarkdownHTML(html: string): string {
  if (!html) return "";

  const placeholders: string[] = [];
  const stash = (content: string): string => {
    const idx = placeholders.push(content) - 1;
    return `\uE000MARI_MD_PH_${idx}\uE001`;
  };

  let out = html.replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, (match) => stash(match));

  out = out.replace(
    /```([A-Za-z0-9_+-]*)(?:<br\b[^>]*>|\r?\n)([\s\S]*?)(?:<br\b[^>]*>|\r?\n)```/g,
    (_m, lang: string, body: string) => {
      const normalizedBody = body.replace(/<br\b[^>]*>/gi, "\n");
      const langBadge = lang ? `<span class="mari-md-codeblock-lang">${lang}</span>` : "";
      return stash(`<pre class="mari-md-codeblock">${langBadge}<code>${normalizedBody}</code></pre>`);
    },
  );

  out = transformHtmlTextSegments(out, (segment) =>
    segment.replace(/`([^`\n]+?)`/g, (_m, code: string) => stash(`<code class="mari-md-inline-code">${code}</code>`)),
  );

  out = transformHtmlTextSegments(out, (segment) =>
    segment.replace(/\\([\\*_~`=[\]!#>-])/g, (_m, ch: string) => `&#${ch.charCodeAt(0)};`),
  );

  out = out.replace(
    /(^|<br\b[^>]*>)\s*(#{1,6})\s+((?:(?!<br\b[^>]*>|<\/(?:div|p|section|article|blockquote|li)\b)[\s\S])+)/gi,
    (_m, lead: string, hashes: string, headingBody: string) => {
      const level = hashes.length;
      return `${lead}<h${level} class="mari-md-heading">${headingBody.trim()}</h${level}>`;
    },
  );

  out = out.replace(
    /(?:^|<br\b[^>]*>)\s*&gt;\s?((?:(?!<br\b[^>]*>)[\s\S])*)(?:<br\b[^>]*>\s*&gt;\s?(?:(?!<br\b[^>]*>)[\s\S])*)*/gi,
    (match) => {
      const hadLeadingBr = /^<br\b[^>]*>/i.test(match);
      const stripped = match.replace(/^<br\b[^>]*>/i, "");
      const lines = stripped.split(/<br\b[^>]*>/i).map((line) => line.replace(/^\s*&gt;\s?/, ""));
      return `${hadLeadingBr ? "" : ""}<blockquote class="mari-md-blockquote">${lines.join("<br>")}</blockquote>`;
    },
  );

  out = transformHtmlTextSegments(out, (segment) => {
    let s = segment;
    s = s.replace(/==([^=\n]+?)==/g, '<mark class="mari-md-highlight">$1</mark>');
    s = s.replace(/~~([^~\n]+?)~~/g, '<del class="mari-md-strikethrough">$1</del>');
    s = s.replace(/\*\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(?<![A-Za-z0-9_])__([^\s_](?:[^_\n]*?[^\s_])?)__(?![A-Za-z0-9_])/g, "<em>$1</em>");
    s = s.replace(/(?<!\*)\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g, "<em>$1</em>");
    s = s.replace(/(?<![A-Za-z0-9_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![A-Za-z0-9_])/g, "<em>$1</em>");
    return s;
  });

  out = out.replace(/\uE000MARI_MD_PH_(\d+)\uE001/g, (_m, idx: string) => placeholders[Number(idx)] ?? "");
  return out;
}

type StreamMarker = "***" | "**" | "~~" | "==" | "*";

function findLastMarkerIndex(
  stack: ReadonlyArray<{ marker: StreamMarker; contentStart: number }>,
  marker: StreamMarker,
): number {
  for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
    if (stack[idx]?.marker === marker) return idx;
  }
  return -1;
}

export function stabilizeStreamingMarkdown(text: string): string {
  if (!text) return text;

  const lines = text.split("\n");
  let inFence = false;
  for (const line of lines) {
    if (!inFence && /^\s*`{3,}/.test(line)) {
      inFence = true;
    } else if (inFence && /^\s*`{3,}\s*$/.test(line)) {
      inFence = false;
    }
  }
  if (inFence) {
    return text;
  }

  const lastLine = lines[lines.length - 1] ?? "";
  if (!lastLine) return text;

  let start = 0;
  const bulletMatch = /^\s*\*\s+/.exec(lastLine);
  if (bulletMatch) {
    start = bulletMatch[0].length;
  }

  let inCode = false;
  let codeContentStart = -1;
  const stack: Array<{ marker: StreamMarker; contentStart: number }> = [];

  let i = start;
  while (i < lastLine.length) {
    const ch = lastLine[i]!;

    if (!inCode && ch === "\\" && i + 1 < lastLine.length) {
      i += 2;
      continue;
    }

    if (ch === "`") {
      if (inCode) {
        inCode = false;
      } else {
        inCode = true;
        codeContentStart = i + 1;
      }
      i += 1;
      continue;
    }

    if (inCode) {
      i += 1;
      continue;
    }

    let marker: StreamMarker | null = null;
    if (lastLine.startsWith("***", i)) {
      marker = "***";
    } else if (lastLine.startsWith("**", i)) {
      marker = "**";
    } else if (lastLine.startsWith("~~", i)) {
      marker = "~~";
    } else if (lastLine.startsWith("==", i)) {
      marker = "==";
    } else if (ch === "*") {
      marker = "*";
    }

    if (!marker) {
      i += 1;
      continue;
    }

    if (marker === "***") {
      const exactIdx = findLastMarkerIndex(stack, "***");
      if (exactIdx !== -1) {
        stack.splice(exactIdx);
        i += 3;
        continue;
      }
      const top = stack[stack.length - 1];
      if (top?.marker === "**") {
        stack.pop();
        i += 2;
        continue;
      }
      if (top?.marker === "*") {
        stack.pop();
        i += 1;
        continue;
      }
      stack.push({ marker: "***", contentStart: i + 3 });
      i += 3;
      continue;
    }

    const existingIdx = findLastMarkerIndex(stack, marker);
    if (existingIdx !== -1) {
      if (marker === "*" && i > 0 && /\s/.test(lastLine[i - 1]!)) {
        i += 1;
        continue;
      }
      stack.splice(existingIdx);
      i += marker.length;
      continue;
    }

    if (marker === "*" && i + 1 < lastLine.length && /\s/.test(lastLine[i + 1]!)) {
      i += 1;
      continue;
    }

    stack.push({ marker, contentStart: i + marker.length });
    i += marker.length;
  }

  let closing = "";
  if (inCode && lastLine.slice(codeContentStart).trim().length > 0) {
    closing += "`";
  }
  for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
    const entry = stack[idx]!;
    if (lastLine.slice(entry.contentStart).trim().length > 0) {
      closing += entry.marker;
    }
  }

  return closing ? `${text}${closing}` : text;
}
