import { isRecord } from "../../../../engine/shared/value-readers";
import { estimateTextTokens } from "../../lib/card-token-recommendation";

export { formatEstimatedTokens } from "../../lib/card-token-recommendation";

export type CharacterTokenData = {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  scenario?: unknown;
  first_mes?: unknown;
  mes_example?: unknown;
  creator_notes?: unknown;
  system_prompt?: unknown;
  post_history_instructions?: unknown;
  alternate_greetings?: unknown;
  extensions?: unknown;
  character_book?: unknown;
};

function collectString(value: unknown, output: string[]): void {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (trimmed) output.push(trimmed);
}

function collectStringArray(value: unknown, output: string[]): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    collectString(item, output);
  }
}

function collectCharacterBook(book: unknown, output: string[]): void {
  if (!isRecord(book)) return;

  collectString(book.name, output);
  collectString(book.description, output);

  const rawEntries = book.entries;
  const entries = Array.isArray(rawEntries) ? rawEntries : isRecord(rawEntries) ? Object.values(rawEntries) : [];

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    collectString(entry.name, output);
    collectString(entry.comment, output);
    collectString(entry.content, output);
    collectStringArray(entry.keys, output);
    collectStringArray(entry.secondary_keys, output);
  }
}

export function estimateCharacterCardTokens(data: CharacterTokenData | null | undefined): number {
  if (!data) return 0;

  const parts: string[] = [];

  collectString(data.name, parts);
  collectString(data.description, parts);
  collectString(data.personality, parts);
  collectString(data.scenario, parts);
  collectString(data.first_mes, parts);
  collectString(data.mes_example, parts);
  collectString(data.creator_notes, parts);
  collectString(data.system_prompt, parts);
  collectString(data.post_history_instructions, parts);
  collectStringArray(data.alternate_greetings, parts);

  if (isRecord(data.extensions)) {
    collectString(data.extensions.backstory, parts);
    collectString(data.extensions.appearance, parts);
    collectString(data.extensions.world, parts);
    if (isRecord(data.extensions.depth_prompt)) {
      collectString(data.extensions.depth_prompt.prompt, parts);
    }
  }

  collectCharacterBook(data.character_book, parts);

  return estimateTextTokens(parts.join("\n"));
}
