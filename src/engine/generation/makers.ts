import type { LlmGateway, LlmRequest } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import { createInlineThinkingStreamParser } from "../generation-core/llm/inline-thinking";
import { userFacingError } from "../shared/user-facing-error";
import { isRecord, readString, type JsonRecord } from "./runtime-records";

export type MakerEvent =
  | { type: "token"; data: string }
  | { type: "done"; data: string }
  | { type: "error"; data: string }
  | {
      type: "batch_start";
      data: {
        batch: number;
        totalBatches: number;
        batchSize: number;
        entriesSoFar: number;
        totalEntries: number;
      };
    }
  | {
      type: "batch_done";
      data: {
        batch: number;
        totalBatches: number;
        batchEntryCount: number;
        totalEntriesSoFar: number;
      };
    }
  | {
      type: "batch_warning";
      data: {
        batch: number;
        totalBatches: number;
        message: string;
      };
    }
  | {
      type: "saved";
      data: {
        count: number;
        lorebookId: string;
      };
    };

export interface MakerCapabilities {
  llm: LlmGateway;
  storage?: StorageGateway;
}

export interface CharacterOrPersonaMakerInput {
  prompt: string;
  connectionId: string;
  streaming?: boolean;
  referenceTags?: string[];
  nameHint?: string;
  preserveNameSpelling?: boolean;
  declensionHint?: string;
}

export interface LorebookMakerInput {
  prompt: string;
  connectionId: string;
  entryCount?: number;
  lorebookId?: string;
  streaming?: boolean;
}

const CHARACTER_MAX_TOKENS = 8192;
const PERSONA_MAX_TOKENS = 4096;
const LOREBOOK_MAX_TOKENS = 16384;
const LOREBOOK_BATCH_SIZE = 15;
const DEFAULT_LOREBOOK_ENTRIES = 10;
const MIN_LOREBOOK_ENTRIES = 1;
const MAX_LOREBOOK_ENTRIES = 200;

const CHARACTER_MAKER_SYSTEM_PROMPT = `You are a creative character designer. Generate a rich, vivid, well-structured character card as a single valid JSON object.

Return ONLY valid JSON with these fields:
{
  "name": "Character's full name",
  "description": "Concise overview of who the character is, their role, and defining traits.",
  "personality": "Core temperament, habits, flaws, values, and interpersonal style.",
  "scenario": "Starting context or setting where the user meets or interacts with the character.",
  "first_mes": "An engaging opening message written in the character's voice.",
  "mes_example": "2-3 short sample exchanges showing the character's voice and cadence.",
  "creator_notes": "Brief notes on tone, boundaries, or usage tips.",
  "system_prompt": "Optional character-specific style guidance (or empty string).",
  "post_history_instructions": "Optional short reminder for staying in character (or empty string).",
  "backstory": "Key history, formative events, and relationships.",
  "appearance": "Distinctive physical details, attire, posture, and mannerisms.",
  "tags": ["short", "descriptive", "tags"],
  "publicProfile": {
    "displayName": "Public display name chosen by the character as their own public self-presentation",
    "handle": "Short social/profile handle without leading @",
    "bio": "Short profile bio written in the character's voice"
  }
}

Guidelines:
- Treat "publicProfile" (displayName, handle, bio) as details chosen by the character as their own public self-presentation.
- Write the handle and bio in the character's voice, keeping them authentic and concise.
- Ensure every field is a string except "tags" (array of strings) and "publicProfile" (object).
- Output strictly valid JSON with no markdown commentary outside the JSON object.`;

const PERSONA_MAKER_SYSTEM_PROMPT = `You are a creative character designer helping a user create a player persona for interactive fiction and conversation.

Return ONLY a single valid JSON object with these string fields:
{
  "name": "Persona name",
  "description": "Concise summary of who the persona is.",
  "personality": "Temperament, communication style, quirks, and motivations.",
  "scenario": "Optional default starting context or background dynamic.",
  "backstory": "Formative history and notable ties.",
  "appearance": "Distinctive visual details, style, and presence."
}

Output strictly valid JSON with no surrounding commentary.`;

const LOREBOOK_MAKER_SYSTEM_PROMPT = `You are a worldbuilding archivist. Generate structured lorebook entries as a single valid JSON object.

Return ONLY valid JSON matching this structure:
{
  "lorebook_name": "Title of the lorebook",
  "lorebook_description": "Brief description of the world or topic covered.",
  "category": "world",
  "entries": [
    {
      "name": "Entry title",
      "content": "Detailed, usable canon entry text.",
      "keys": ["primary keyword", "alias"],
      "secondary_keys": ["optional context keyword"],
      "tag": "location | faction | item | history | magic | character | culture",
      "constant": false,
      "order": 100
    }
  ]
}

Guidelines:
- Use "category" from: "world", "character", "persona", "chat", "global".
- Make every entry distinct, concrete, and directly useful during storytelling.
- Provide practical lowercase trigger keywords in "keys".
- Output strictly valid JSON with no prose outside the JSON object.`;

function createAbortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function assertReady(prompt: string, connectionId: string, signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
  if (!prompt.trim()) throw userFacingError("Describe what to make first.");
  if (!connectionId.trim()) throw userFacingError("Pick a connection to generate with first.");
}

function buildStreamError(chunk: { text?: string; data?: unknown }): Error {
  const dataRecord = isRecord(chunk.data) ? chunk.data : null;
  const message =
    readString(chunk.text).trim() ||
    readString(dataRecord?.message).trim() ||
    (typeof chunk.data === "string" ? chunk.data.trim() : "") ||
    "Generation failed.";
  const error = new Error(message) as Error & { code?: string };
  const code = readString(dataRecord?.code).trim();
  if (code) error.code = code;
  return error;
}

function stripInlineThinking(raw: string): string {
  if (!raw) return "";
  const parser = createInlineThinkingStreamParser();
  const visible: string[] = [];
  for (const part of parser.push(raw)) {
    if (part.type === "content" && part.text) visible.push(part.text);
  }
  for (const part of parser.flush()) {
    if (part.type === "content" && part.text) visible.push(part.text);
  }
  return visible.join("");
}

function unwrapJsonPayload(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // Fall through to fenced or braced extraction.
  }

  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let lastValidFence: string | null = null;
  for (const match of trimmed.matchAll(fenceRe)) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    try {
      JSON.parse(inner);
      lastValidFence = inner;
    } catch {
      // Keep scanning.
    }
  }
  if (lastValidFence) return lastValidFence;

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Fall through to trimmed output.
    }
  }

  return trimmed;
}

async function* runMakerCompletion(
  llm: LlmGateway,
  request: LlmRequest,
  streaming: boolean,
  signal?: AbortSignal,
): AsyncGenerator<MakerEvent, string> {
  if (signal?.aborted) throw createAbortError();

  if (!streaming) {
    const raw = await llm.complete(request, signal, { cancelOnAbort: true });
    if (signal?.aborted) throw createAbortError();
    const visible = stripInlineThinking(raw);
    if (visible) {
      yield { type: "token", data: visible };
    }
    return visible;
  }

  const parser = createInlineThinkingStreamParser();
  let visible = "";
  for await (const chunk of llm.stream(request, signal)) {
    if (signal?.aborted) throw createAbortError();
    if (chunk.type === "error") {
      throw buildStreamError(chunk);
    }
    if (chunk.type === "token") {
      const piece = typeof chunk.text === "string" ? chunk.text : typeof chunk.data === "string" ? chunk.data : "";
      if (!piece) continue;
      for (const part of parser.push(piece)) {
        if (part.type === "content" && part.text) {
          visible += part.text;
          yield { type: "token", data: part.text };
        }
      }
    }
  }
  if (signal?.aborted) throw createAbortError();
  for (const part of parser.flush()) {
    if (part.type === "content" && part.text) {
      visible += part.text;
      yield { type: "token", data: part.text };
    }
  }
  return visible;
}

async function collectMakerCompletionBuffered(
  llm: LlmGateway,
  request: LlmRequest,
  streaming: boolean,
  signal?: AbortSignal,
): Promise<{ visible: string; tokens: string[] }> {
  const tokens: string[] = [];
  const gen = runMakerCompletion(llm, request, streaming, signal);
  while (true) {
    const next = await gen.next();
    if (next.done) {
      return { visible: next.value, tokens };
    }
    if (next.value.type === "token") {
      tokens.push(next.value.data);
    }
  }
}

function buildCharacterUserPrompt(input: CharacterOrPersonaMakerInput): string {
  const sections: string[] = [input.prompt.trim()];
  const nameHint = readString(input.nameHint).trim();
  if (nameHint) {
    sections.push(
      input.preserveNameSpelling === false
        ? `Suggested name: ${nameHint}`
        : `Required exact name (preserve exact spelling and capitalization): ${nameHint}`,
    );
  }
  const declensionHint = readString(input.declensionHint).trim();
  if (declensionHint) {
    sections.push(`Name grammar / declension notes: ${declensionHint}`);
  }
  const tags = (input.referenceTags ?? []).map((tag) => tag.trim()).filter(Boolean);
  if (tags.length > 0) {
    sections.push(`Reference tags / themes to weave in: ${tags.join(", ")}`);
  }
  return sections.join("\n\n");
}

export async function* generateCharacterMaker(
  capabilities: MakerCapabilities,
  input: CharacterOrPersonaMakerInput,
  signal?: AbortSignal,
): AsyncGenerator<MakerEvent> {
  assertReady(input.prompt, input.connectionId, signal);
  const request: LlmRequest = {
    connectionId: input.connectionId.trim(),
    messages: [
      { role: "system", content: CHARACTER_MAKER_SYSTEM_PROMPT },
      { role: "user", content: buildCharacterUserPrompt(input) },
    ],
    parameters: {
      temperature: 1,
      maxTokens: CHARACTER_MAX_TOKENS,
      responseFormat: "json_object",
    },
  };

  const visible = yield* runMakerCompletion(capabilities.llm, request, input.streaming === true, signal);
  yield { type: "done", data: unwrapJsonPayload(visible) };
}

export async function* generatePersonaMaker(
  capabilities: MakerCapabilities,
  input: CharacterOrPersonaMakerInput,
  signal?: AbortSignal,
): AsyncGenerator<MakerEvent> {
  assertReady(input.prompt, input.connectionId, signal);
  const request: LlmRequest = {
    connectionId: input.connectionId.trim(),
    messages: [
      { role: "system", content: PERSONA_MAKER_SYSTEM_PROMPT },
      { role: "user", content: input.prompt.trim() },
    ],
    parameters: {
      temperature: 1,
      maxTokens: PERSONA_MAX_TOKENS,
      responseFormat: "json_object",
    },
  };

  const visible = yield* runMakerCompletion(capabilities.llm, request, input.streaming === true, signal);
  yield { type: "done", data: unwrapJsonPayload(visible) };
}

interface NormalizedLorebookEntry {
  name: string;
  content: string;
  keys: string[];
  secondary_keys: string[];
  tag: string;
  constant: boolean;
  order: number;
}

interface ParsedLorebookBatch {
  lorebookName: string;
  lorebookDescription: string;
  category: string;
  entries: NormalizedLorebookEntry[];
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function parseLorebookBatchPayload(raw: string, baseOrderIndex: number): ParsedLorebookBatch | null {
  const unwrapped = unwrapJsonPayload(raw);
  if (!unwrapped) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
  const entries: NormalizedLorebookEntry[] = [];
  for (let index = 0; index < rawEntries.length; index += 1) {
    const item = rawEntries[index];
    if (!isRecord(item)) continue;
    const name = readString(item.name).trim();
    const content = readString(item.content).trim();
    if (!name && !content) continue;
    const keys = readStringList(item.keys);
    const secondaryKeys = readStringList(Array.isArray(item.secondary_keys) ? item.secondary_keys : item.secondaryKeys);
    const order =
      typeof item.order === "number" && Number.isFinite(item.order)
        ? Math.trunc(item.order)
        : (baseOrderIndex + entries.length + 1) * 100;
    entries.push({
      name: name || `Entry ${baseOrderIndex + entries.length + 1}`,
      content,
      keys,
      secondary_keys: secondaryKeys,
      tag: readString(item.tag).trim(),
      constant: item.constant === true,
      order,
    });
  }

  return {
    lorebookName: readString(parsed.lorebook_name ?? parsed.lorebookName ?? parsed.name).trim(),
    lorebookDescription: readString(
      parsed.lorebook_description ?? parsed.lorebookDescription ?? parsed.description,
    ).trim(),
    category: readString(parsed.category).trim(),
    entries,
  };
}

function clampLorebookEntryCount(entryCount?: number): number {
  if (typeof entryCount !== "number" || !Number.isFinite(entryCount)) return DEFAULT_LOREBOOK_ENTRIES;
  return Math.max(MIN_LOREBOOK_ENTRIES, Math.min(MAX_LOREBOOK_ENTRIES, Math.trunc(entryCount)));
}

function buildLorebookBatchPrompt(args: {
  prompt: string;
  batch: number;
  totalBatches: number;
  batchSize: number;
  existingNames: string[];
  retryReminder?: boolean;
}): string {
  const lines: string[] = [
    `World / Topic:\n${args.prompt.trim()}`,
    `Generate exactly ${args.batchSize} distinct lorebook entr${args.batchSize === 1 ? "y" : "ies"} for batch ${args.batch} of ${args.totalBatches}.`,
  ];
  if (args.existingNames.length > 0) {
    lines.push(
      `Already generated entries (do NOT duplicate these topics or titles):\n- ${args.existingNames.slice(-60).join("\n- ")}`,
    );
  }
  if (args.retryReminder) {
    lines.push(
      'IMPORTANT: Your previous response did not contain a valid "entries" array. Return ONLY a single valid JSON object with a non-empty "entries" array.',
    );
  }
  return lines.join("\n\n");
}

export async function* generateLorebookMaker(
  capabilities: MakerCapabilities,
  input: LorebookMakerInput,
  signal?: AbortSignal,
): AsyncGenerator<MakerEvent> {
  assertReady(input.prompt, input.connectionId, signal);

  const totalEntries = clampLorebookEntryCount(input.entryCount);
  const totalBatches = Math.ceil(totalEntries / LOREBOOK_BATCH_SIZE);
  const streaming = input.streaming === true;
  const connectionId = input.connectionId.trim();

  let lorebookName = "";
  let lorebookDescription = "";
  let category = "world";
  const allEntries: NormalizedLorebookEntry[] = [];
  const existingNames: string[] = [];

  for (let batch = 1; batch <= totalBatches; batch += 1) {
    if (signal?.aborted) throw createAbortError();
    const remaining = totalEntries - (batch - 1) * LOREBOOK_BATCH_SIZE;
    const batchSize = Math.min(LOREBOOK_BATCH_SIZE, Math.max(1, remaining));

    yield {
      type: "batch_start",
      data: {
        batch,
        totalBatches,
        batchSize,
        entriesSoFar: allEntries.length,
        totalEntries,
      },
    };

    const makeBatchRequest = (retryReminder: boolean): LlmRequest => ({
      connectionId,
      messages: [
        { role: "system", content: LOREBOOK_MAKER_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildLorebookBatchPrompt({
            prompt: input.prompt,
            batch,
            totalBatches,
            batchSize,
            existingNames,
            retryReminder,
          }),
        },
      ],
      parameters: {
        temperature: 1,
        maxTokens: LOREBOOK_MAX_TOKENS,
        responseFormat: "json_object",
      },
    });

    const firstAttempt = await collectMakerCompletionBuffered(
      capabilities.llm,
      makeBatchRequest(false),
      streaming,
      signal,
    );
    let parsed = parseLorebookBatchPayload(firstAttempt.visible, allEntries.length);

    if (parsed && parsed.entries.length > 0) {
      for (const token of firstAttempt.tokens) {
        yield { type: "token", data: token };
      }
    } else {
      const retryVisible = yield* runMakerCompletion(capabilities.llm, makeBatchRequest(true), streaming, signal);
      parsed = parseLorebookBatchPayload(retryVisible, allEntries.length);
    }

    if (!parsed || parsed.entries.length === 0) {
      yield {
        type: "batch_warning",
        data: {
          batch,
          totalBatches,
          message: `Batch ${batch} of ${totalBatches} did not produce any valid lorebook entries.`,
        },
      };
      yield {
        type: "batch_done",
        data: {
          batch,
          totalBatches,
          batchEntryCount: 0,
          totalEntriesSoFar: allEntries.length,
        },
      };
      continue;
    }

    if (!lorebookName && parsed.lorebookName) lorebookName = parsed.lorebookName;
    if (!lorebookDescription && parsed.lorebookDescription) lorebookDescription = parsed.lorebookDescription;
    if (parsed.category) category = parsed.category;

    for (const entry of parsed.entries) {
      allEntries.push(entry);
      existingNames.push(entry.name);
    }

    yield {
      type: "batch_done",
      data: {
        batch,
        totalBatches,
        batchEntryCount: parsed.entries.length,
        totalEntriesSoFar: allEntries.length,
      },
    };
  }

  const targetLorebookId = readString(input.lorebookId).trim();
  if (targetLorebookId && capabilities.storage && allEntries.length > 0) {
    const rowsToSave: JsonRecord[] = allEntries.map((entry) => ({
      lorebookId: targetLorebookId,
      name: entry.name.slice(0, 200),
      content: entry.content,
      keys: entry.keys,
      secondaryKeys: entry.secondary_keys,
      tag: entry.tag,
      constant: entry.constant,
      order: entry.order,
      enabled: true,
    }));
    await capabilities.storage.createLorebookEntries(targetLorebookId, rowsToSave);
    yield {
      type: "saved",
      data: {
        count: rowsToSave.length,
        lorebookId: targetLorebookId,
      },
    };
  }

  yield {
    type: "done",
    data: JSON.stringify({
      lorebook_name: lorebookName,
      lorebook_description: lorebookDescription,
      category,
      entries: allEntries,
    }),
  };
}
