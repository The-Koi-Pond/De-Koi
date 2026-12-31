// ──────────────────────────────────────────────
// Shared helpers for reading uncarded cast names from a source chat and creating library cards
// ──────────────────────────────────────────────
// Kept in engine/shared so cross-mode flows (like Fic → Script or shared Script → Roleplay/Chat)
// can work from persisted chat metadata without importing sibling mode internals.
import type { LlmGateway, LlmMessage } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import { extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import { isRecord, parseRecord, readString, type JsonRecord } from "../generation/runtime-records";
import { parseGameJsonish } from "./parsing-jsonish";
import { untilAborted } from "./until-aborted";
import { userFacingError } from "./user-facing-error";

export interface DraftedCharacterCard {
  name: string;
  description: string;
  personality: string;
}

class SourceCastParseError extends Error {}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function dedupeNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of names) {
    const trimmed = raw.trim();
    if (trimmed && !out.some((entry) => sameName(entry, trimmed))) out.push(trimmed);
  }
  return out;
}

/**
 * Reads uncarded cast names stored in persisted mode metadata (a fic's request cast or a shared script's guide name).
 * Neutral metadata reader so sibling modes stay isolated.
 */
export function readSourceUncardedNames(chat: JsonRecord): string[] {
  const mode = readString(chat.mode).trim();
  const metadata = parseRecord(chat.metadata);
  if (mode === "fanfic") {
    const request = parseRecord(parseRecord(metadata.fanfic).request);
    if (!Array.isArray(request.characters)) return [];
    return dedupeNames(request.characters.filter((item): item is string => typeof item === "string"));
  }
  if (mode === "trance") {
    const guideName = readString(parseRecord(metadata.trance).guideName).trim();
    if (!guideName) return [];
    const parts = guideName
      .split(/\s*,\s*|\s+&\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
    return dedupeNames(parts.length > 0 ? parts : [guideName]);
  }
  return [];
}

/** Formats any saved voice sheets on a fic for the requested names, or "" when none apply. */
export function readSourceVoiceHints(chat: JsonRecord, names: readonly string[]): string {
  if (readString(chat.mode).trim() !== "fanfic" || names.length === 0) return "";
  const voices = parseRecord(parseRecord(chat.metadata).fanfic).voices;
  if (!Array.isArray(voices)) return "";
  const blocks: string[] = [];
  for (const raw of voices) {
    if (!isRecord(raw)) continue;
    const name = readString(raw.name).trim();
    if (!name || !names.some((wanted) => sameName(wanted, name))) continue;
    const lines = [
      `### ${name}`,
      readString(raw.cadence).trim() ? `Cadence: ${readString(raw.cadence).trim()}` : "",
      readString(raw.tells).trim() ? `Tells: ${readString(raw.tells).trim()}` : "",
      readString(raw.avoids).trim() ? `Avoids: ${readString(raw.avoids).trim()}` : "",
      Array.isArray(raw.samples) && raw.samples.length > 0
        ? `Samples:\n${raw.samples
            .filter((sample): sample is string => typeof sample === "string" && sample.trim().length > 0)
            .map((sample) => `- ${sample.trim()}`)
            .join("\n")}`
        : "",
    ].filter(Boolean);
    if (lines.length > 1) blocks.push(lines.join("\n"));
  }
  return blocks.length > 0 ? `## Voice sheets\n${blocks.join("\n\n")}` : "";
}

/** Builds a V2 character card payload for a character created from a story/script. */
function buildGeneratedCharacterCardData(
  name: string,
  card: { description: string; personality: string },
  creatorNotes: string,
): JsonRecord {
  return {
    name,
    description: card.description,
    personality: card.personality,
    scenario: "",
    first_mes: "",
    mes_example: "",
    creator_notes: creatorNotes,
    system_prompt: "",
    post_history_instructions: "",
    creator: "",
    character_version: "1.0",
    tags: [],
    alternate_greetings: [],
    extensions: {},
    character_book: null,
  };
}

const CARD_REPLY_TOKENS = 2400;

function buildCardDraftMessages(input: {
  sourceTitle: string;
  sourceKind: string;
  names: readonly string[];
  voiceHints: string;
  transcript: string;
}): LlmMessage[] {
  const nameList = input.names.join(", ");
  const system = [
    `You write character cards for ${nameList} based on the ${input.sourceKind} "${input.sourceTitle}".`,
    "Keep to what the source shows: don't invent unrelated backstory or soften their voice.",
    "",
    "Reply with one JSON object and nothing else:",
    "{",
    `  "cards": [{ "name": exact character name, "description": who they are, how they look, their history in the ${input.sourceKind}, what they want and how they talk, "personality": a short line of traits }]`,
    "}",
    `Include one entry for each of: ${nameList}.`,
  ].join("\n");
  const sections = [
    input.voiceHints.trim(),
    `## The ${input.sourceKind}\n${input.transcript}`,
    "Write the JSON now.",
  ].filter(Boolean);
  return [
    { role: "system", content: system },
    { role: "user", content: sections.join("\n\n") },
  ];
}

function parseDraftedCards(raw: string, wantedNames: readonly string[]): DraftedCharacterCard[] {
  let reply: unknown = null;
  try {
    reply = parseGameJsonish(extractLeadingThinkingBlocks(raw).cleanText);
  } catch {
    reply = null;
  }
  const rawCards = isRecord(reply) && Array.isArray(reply.cards) ? reply.cards : [];
  const parsed = rawCards.filter(isRecord).map((card) => ({
    name: readString(card.name).trim(),
    description: readString(card.description).trim(),
    personality: readString(card.personality).trim(),
  }));
  const matched: DraftedCharacterCard[] = [];
  for (const name of wantedNames) {
    const found = parsed.find((card) => sameName(card.name, name) && card.description);
    if (!found) throw new SourceCastParseError(`The setup has no card for ${name}.`);
    matched.push({ name, description: found.description, personality: found.personality });
  }
  return matched;
}

/**
 * Drafts character card profiles for uncarded characters using the source transcript and any voice sheets.
 * Retries once if the model's JSON reply can't be read.
 */
export async function draftCharacterCardsFromSource(
  llm: LlmGateway,
  input: {
    connectionId: string;
    sourceTitle: string;
    sourceKind: string;
    names: readonly string[];
    voiceHints?: string;
    transcript: string;
  },
  signal?: AbortSignal,
): Promise<DraftedCharacterCard[]> {
  const wanted = dedupeNames(input.names);
  if (wanted.length === 0) return [];
  const messages = buildCardDraftMessages({
    sourceTitle: input.sourceTitle || "Untitled",
    sourceKind: input.sourceKind,
    names: wanted,
    voiceHints: input.voiceHints ?? "",
    transcript: input.transcript,
  });
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const raw = await untilAborted(
      llm.complete(
        { connectionId: input.connectionId, messages, parameters: { maxTokens: CARD_REPLY_TOKENS } },
        signal,
        {
          cancelOnAbort: true,
        },
      ),
      signal,
    );
    try {
      return parseDraftedCards(raw, wanted);
    } catch (error) {
      if (attempt >= 1 || !(error instanceof SourceCastParseError)) {
        if (error instanceof SourceCastParseError) {
          throw userFacingError("Couldn't write character cards from this story. Try again.");
        }
        throw error;
      }
    }
  }
}

/**
 * Saves drafted character cards to the library. Rolls back any created cards if a later write fails.
 */
export async function createDraftedCharacterCards(
  storage: StorageGateway,
  drafts: readonly DraftedCharacterCard[],
  creatorNotes: string,
): Promise<Array<{ id: string; name: string; description: string }>> {
  const created: Array<{ id: string; name: string; description: string }> = [];
  try {
    for (const draft of drafts) {
      const row = await storage.create<JsonRecord>("characters", {
        name: draft.name,
        data: buildGeneratedCharacterCardData(draft.name, draft, creatorNotes),
      });
      const id = readString(row.id).trim();
      if (!id) throw new Error(`Created card for ${draft.name} had no id.`);
      created.push({ id, name: draft.name, description: draft.description });
    }
    return created;
  } catch (error) {
    for (const card of created) {
      await storage.delete("characters", card.id).catch(() => undefined);
    }
    throw error;
  }
}
