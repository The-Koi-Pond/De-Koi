type CaseMode = "none" | "upper" | "lower";

function isAsciiDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function expandReplacementTemplate(
  template: string,
  match: string,
  captures: readonly (string | undefined)[],
  offset: number,
  wholeString: string,
  groups: Record<string, string | undefined> | undefined,
): string {
  let out = "";
  let mode: CaseMode = "none";
  let nextCharMode: CaseMode = "none";

  const appendText = (chunk: string) => {
    for (let idx = 0; idx < chunk.length; idx += 1) {
      const ch = chunk[idx]!;
      if (nextCharMode === "upper") {
        out += ch.toUpperCase();
        nextCharMode = "none";
      } else if (nextCharMode === "lower") {
        out += ch.toLowerCase();
        nextCharMode = "none";
      } else if (mode === "upper") {
        out += ch.toUpperCase();
      } else if (mode === "lower") {
        out += ch.toLowerCase();
      } else {
        out += ch;
      }
    }
  };

  let i = 0;
  while (i < template.length) {
    const ch = template[i]!;

    if (ch === "\\") {
      const next = template[i + 1];
      const afterNext = template[i + 2];
      if (
        next === "\\" &&
        afterNext !== undefined &&
        (afterNext === "U" || afterNext === "L" || afterNext === "E" || afterNext === "u" || afterNext === "l")
      ) {
        out += `\\${afterNext}`;
        i += 3;
        continue;
      }
      if (next === "U") {
        mode = "upper";
        i += 2;
        continue;
      }
      if (next === "L") {
        mode = "lower";
        i += 2;
        continue;
      }
      if (next === "E") {
        mode = "none";
        nextCharMode = "none";
        i += 2;
        continue;
      }
      if (next === "u") {
        nextCharMode = "upper";
        i += 2;
        continue;
      }
      if (next === "l") {
        nextCharMode = "lower";
        i += 2;
        continue;
      }
      appendText(ch);
      i += 1;
      continue;
    }

    if (ch === "$") {
      const next = template[i + 1];
      if (next === "$") {
        appendText("$");
        i += 2;
        continue;
      }
      if (next === "&") {
        appendText(match);
        i += 2;
        continue;
      }
      if (next === "`") {
        appendText(wholeString.slice(0, offset));
        i += 2;
        continue;
      }
      if (next === "'") {
        appendText(wholeString.slice(offset + match.length));
        i += 2;
        continue;
      }
      if (next === "<" && groups !== undefined) {
        const closeIndex = template.indexOf(">", i + 2);
        if (closeIndex > i + 2) {
          const groupName = template.slice(i + 2, closeIndex);
          appendText(groups[groupName] ?? "");
          i = closeIndex + 1;
          continue;
        }
      }
      if (isAsciiDigit(next)) {
        const second = template[i + 2];
        if (isAsciiDigit(second)) {
          const twoDigit = Number(template.slice(i + 1, i + 3));
          if (twoDigit >= 1 && twoDigit <= captures.length) {
            appendText(captures[twoDigit - 1] ?? "");
            i += 3;
            continue;
          }
        }
        const oneDigit = Number(next);
        if (oneDigit >= 1 && oneDigit <= captures.length) {
          appendText(captures[oneDigit - 1] ?? "");
          i += 2;
          continue;
        }
      }
      appendText("$");
      i += 1;
      continue;
    }

    appendText(ch);
    i += 1;
  }

  return out;
}

export function applyRegexReplacement(
  text: string,
  regex: RegExp,
  replacement: string,
  resolveReplacement?: (value: string) => string,
): string {
  if (regex.global || regex.sticky) {
    regex.lastIndex = 0;
  }

  let resolvedTemplate: string | null = null;

  return text.replace(regex, (match: string, ...args: unknown[]) => {
    if (resolvedTemplate === null) {
      resolvedTemplate = resolveReplacement ? resolveReplacement(replacement) : replacement;
    }

    const lastArg = args[args.length - 1];
    const hasGroups =
      lastArg !== null &&
      typeof lastArg === "object" &&
      typeof args[args.length - 2] === "string" &&
      typeof args[args.length - 3] === "number";

    const groups = hasGroups ? (lastArg as Record<string, string | undefined>) : undefined;
    const wholeString = (hasGroups ? args[args.length - 2] : args[args.length - 1]) as string;
    const offset = (hasGroups ? args[args.length - 3] : args[args.length - 2]) as number;
    const captures = (hasGroups ? args.slice(0, args.length - 3) : args.slice(0, args.length - 2)) as Array<
      string | undefined
    >;

    return expandReplacementTemplate(resolvedTemplate, match, captures, offset, wholeString, groups);
  });
}
