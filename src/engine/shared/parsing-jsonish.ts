const MAX_UNWRAP_LAYERS = 2;

function unwrapNestedJsonString(value: unknown, depth = 0): unknown {
  if (typeof value !== "string" || depth >= MAX_UNWRAP_LAYERS) {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return unwrapNestedJsonString(parsed, depth + 1);
  } catch {
    return value;
  }
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json|jsonc|javascript|js)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1].trim();
  }
  if (/^```(?:json|jsonc|javascript|js)?\s*/i.test(trimmed)) {
    return trimmed
      .replace(/^```(?:json|jsonc|javascript|js)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
  }
  return trimmed;
}

function extractBalancedObjectCandidates(text: string): string[] {
  const candidates: string[] = [];
  for (let start = 0; start < text.length; start += 1) {
    const opener = text[start];
    if (opener !== "{" && opener !== "[") continue;
    const closer = opener === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === opener) {
        depth += 1;
      } else if (ch === closer) {
        depth -= 1;
        if (depth === 0) {
          candidates.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }
  return candidates;
}

function escapeControlCharsAndStripComments(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, "0")}`;
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      if (i < input.length && input[i] === "\n") {
        out += "\n";
      }
      continue;
    }

    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      if (i < input.length) {
        i += 1;
      }
      continue;
    }

    out += ch;
  }

  return out;
}

function removeTrailingCommasOutsideStrings(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ",") {
      let lookahead = i + 1;
      while (lookahead < input.length && /\s/.test(input[lookahead]!)) {
        lookahead += 1;
      }
      const nextChar = input[lookahead];
      if (nextChar === "}" || nextChar === "]") {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function repairJsonish(input: string): string {
  let repaired = escapeControlCharsAndStripComments(input);
  repaired = repaired.replace(
    /((?:"(?:\\.|[^"\\])*"|[}\]]|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?))([ \t]*\r?\n[ \t]*)(?="(?:\\.|[^"\\])+"\s*:)/g,
    "$1,$2",
  );
  repaired = removeTrailingCommasOutsideStrings(repaired);
  return repaired;
}

function tryParse(candidate: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const parsed: unknown = JSON.parse(candidate);
    return { ok: true, value: unwrapNestedJsonString(parsed) };
  } catch {
    return { ok: false };
  }
}

export function parseGameJsonish(raw: string): unknown {
  const trimmed = raw.trim();
  const direct = tryParse(trimmed);
  if (direct.ok) return direct.value;

  const unfenced = stripMarkdownFences(trimmed);
  if (unfenced !== trimmed) {
    const parsedUnfenced = tryParse(unfenced);
    if (parsedUnfenced.ok) return parsedUnfenced.value;
  }

  const repairedUnfenced = repairJsonish(unfenced);
  const parsedRepairedUnfenced = tryParse(repairedUnfenced);
  if (parsedRepairedUnfenced.ok) return parsedRepairedUnfenced.value;

  const candidates = extractBalancedObjectCandidates(unfenced);
  for (const candidate of candidates) {
    const parsedCandidate = tryParse(candidate);
    if (parsedCandidate.ok) return parsedCandidate.value;

    const repairedCandidate = repairJsonish(candidate);
    const parsedRepaired = tryParse(repairedCandidate);
    if (parsedRepaired.ok) return parsedRepaired.value;
  }

  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = unfenced.slice(firstBrace, lastBrace + 1);
    const parsedSlice = tryParse(slice);
    if (parsedSlice.ok) return parsedSlice.value;

    const parsedRepairedSlice = tryParse(repairJsonish(slice));
    if (parsedRepairedSlice.ok) return parsedRepairedSlice.value;
  }

  return unwrapNestedJsonString(JSON.parse(repairedUnfenced));
}
