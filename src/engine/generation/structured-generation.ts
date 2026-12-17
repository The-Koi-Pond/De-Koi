import type { LlmGateway, LlmMessage, LlmRequest } from "../capabilities/llm";
import { extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import type { z } from "zod";
import { errorMessage } from "../shared/error-text";

interface StructuredGenerationFailure {
  taskName: string;
  message: string;
  validationErrors: string[];
  raw: string;
}

export type StructuredGenerationResult<T> =
  | { ok: true; data: T; raw: string; attempts: number }
  | { ok: false; failure: StructuredGenerationFailure; raw: string; attempts: number };

export interface StructuredGenerationInput<T> {
  taskName: string;
  connectionId?: string | null;
  messages: LlmMessage[];
  parameters?: Record<string, unknown>;
  schema: z.ZodType<T>;
  schemaDescription: string;
  maxRepairAttempts?: number;
  failureMessage: string;
  /** Cancel each model call itself when `signal` aborts (see `LlmCompleteOptions`); off by default. */
  cancelOnAbort?: boolean;
}

export async function generateStructured<T>(
  capabilities: { llm: LlmGateway },
  input: StructuredGenerationInput<T>,
  signal?: AbortSignal,
): Promise<StructuredGenerationResult<T>> {
  const maxRepairAttempts = Math.max(0, Math.trunc(input.maxRepairAttempts ?? 0));
  let messages = input.messages;
  let lastRaw = "";
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= maxRepairAttempts + 1; attempt += 1) {
    const request: LlmRequest = {
      connectionId: input.connectionId,
      messages,
      parameters: input.parameters,
    };
    lastRaw = input.cancelOnAbort
      ? await capabilities.llm.complete(request, signal, { cancelOnAbort: true })
      : await capabilities.llm.complete(request, signal);
    const validation = parseAndValidate(lastRaw, input.schema);
    if (validation.ok) return { ok: true, data: validation.data, raw: lastRaw, attempts: attempt };

    lastErrors = validation.errors;
    if (attempt <= maxRepairAttempts) {
      // Stopped while the model answered: don't start another (paid) call to repair a reply nobody wants.
      signal?.throwIfAborted();
      messages = buildRepairMessages(input, lastRaw, lastErrors);
    }
  }

  const failure = {
    taskName: input.taskName,
    message: input.failureMessage,
    validationErrors: lastErrors,
    raw: lastRaw,
  };
  return { ok: false, failure, raw: lastRaw, attempts: maxRepairAttempts + 1 };
}

function parseAndValidate<T>(
  raw: string,
  schema: z.ZodType<T>,
): { ok: true; data: T } | { ok: false; errors: string[] } {
  let parsed: unknown;
  const cleaned = cleanStructuredText(raw);
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    const closed = closeSingleMissingOuterDelimiter(cleaned);
    if (!closed) return { ok: false, errors: [`parse error: ${errorMessage(error)}`] };
    try {
      parsed = JSON.parse(closed);
    } catch {
      return { ok: false, errors: [`parse error: ${errorMessage(error)}`] };
    }
  }

  const result = schema.safeParse(parsed);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, errors: result.error.issues.map(formatIssue) };
}

function closeSingleMissingOuterDelimiter(raw: string): string | null {
  const trimmed = raw.trim();
  const lastCharacter = trimmed.at(-1);
  if (lastCharacter !== "}" && lastCharacter !== "]") return null;

  const open: string[] = [];
  let inString = false;
  let escaped = false;
  for (const character of trimmed) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString && character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (character === "{" || character === "[") {
      open.push(character);
      continue;
    }
    if (character === "}" || character === "]") {
      const expected = character === "}" ? "{" : "[";
      if (open.pop() !== expected) return null;
    }
  }

  if (inString || escaped || open.length !== 1) return null;
  return `${trimmed}${open[0] === "{" ? "}" : "]"}`;
}

function buildRepairMessages<T>(
  input: StructuredGenerationInput<T>,
  badResponse: string,
  errors: string[],
): LlmMessage[] {
  return [
    ...input.messages,
    {
      role: "user",
      content: [
        `Repair the structured output for task "${input.taskName}".`,
        "Return only one valid JSON object. Do not include markdown fences or explanation.",
        "",
        "Expected JSON schema/shape:",
        input.schemaDescription,
        "",
        "Parse/validation errors:",
        errors.map((error) => `- ${error}`).join("\n"),
        "",
        "Bad response:",
        badResponse,
      ].join("\n"),
    },
  ];
}

function cleanStructuredText(raw: string): string {
  return stripFences(extractLeadingThinkingBlocks(raw).cleanText.trim()).trim();
}

function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json|markdown)?\s*([\s\S]*)\s*```(?:\s*[\s\S]*)?$/i.exec(trimmed);
  return (fenced?.[1] ?? trimmed.replace(/^```(?:json|markdown)?\s*\n?/i, "").replace(/\n?```\s*$/i, "")).trim();
}

function formatIssue(issue: z.ZodIssue): string {
  const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
  return `${path}: ${issue.message}`;
}
