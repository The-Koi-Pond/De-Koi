import { DEFAULT_IMPERSONATE_PROMPT } from "../../../contracts/constants/impersonate";

interface BuildImpersonateInstructionInput {
  customPrompt?: string | null;
  direction?: string | null;
  personaName?: string | null;
  personaDescription?: string | null;
}

const LEGACY_DIRECTION_WRAPPER_RE =
  /^\[Impersonation instruction (?:\u2014|-) write \{\{user\}\}'s next response, steering it toward the following:\s*([\s\S]+?)\]$/;

function normalizeText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function unwrapDirection(raw: string | null | undefined): string {
  const trimmed = normalizeText(raw);
  if (!trimmed) return "";
  const match = LEGACY_DIRECTION_WRAPPER_RE.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function punctuateDirection(direction: string): string {
  if (!direction) return "";
  const lastChar = direction[direction.length - 1] ?? "";
  return `.!?)]}"'`.includes(lastChar) ? direction : `${direction}.`;
}

function renderTemplate(
  template: string,
  values: { personaLabel: string; personaDescription: string; direction: string },
): string {
  const lines = template.split(/\r?\n/).filter((line) => {
    if (!values.personaDescription && line.includes("{{persona_description}}")) return false;
    if (!values.direction && line.includes("{{impersonate_direction}}")) return false;
    return true;
  });

  return lines
    .join("\n")
    .replaceAll("{{user}}", () => values.personaLabel)
    .replaceAll("{{persona_description}}", () => values.personaDescription)
    .replaceAll("{{impersonate_direction}}", () => values.direction)
    .trim();
}

export function buildImpersonateInstruction(input: BuildImpersonateInstructionInput = {}): string {
  const customPrompt = normalizeText(input.customPrompt);
  const direction = unwrapDirection(input.direction);
  const personaLabel = normalizeText(input.personaName) || "{{user}}";
  const personaDescription = normalizeText(input.personaDescription);

  if (customPrompt) {
    const rendered = renderTemplate(customPrompt, { personaLabel, personaDescription, direction });
    if (!customPrompt.includes("{{impersonate_direction}}") && direction) {
      const punctuated = punctuateDirection(direction);
      return rendered ? `${rendered} ${punctuated}` : punctuated;
    }
    return rendered;
  }

  return renderTemplate(DEFAULT_IMPERSONATE_PROMPT, { personaLabel, personaDescription, direction });
}
