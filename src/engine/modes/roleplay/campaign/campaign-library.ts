// The player's own characters and lorebooks a campaign is built around: read from the library, turned into prompt
// text, and found by name for requests that only name them (Deki-senpai's card).
import type { StorageGateway } from "../../../capabilities/storage";
import { boolish, isRecord, parseRecord, readString, type JsonRecord } from "../../../generation/runtime-records";
import { userFacingError } from "../../../shared/user-facing-error";

const MAX_PICKS = 6;
const CHARACTER_CHARS = 3_500;
const FIELD_CHARS = 1_400;
/**
 * Prompt text all picked lorebooks share: no more than six books could fill before, but now one big book can use it
 * all, so a whole world book reaches the planner instead of its first few entries.
 */
const LOREBOOK_CHARS = 48_000;
const ENTRY_CHARS = 1_500;
const LEFT_OUT_CHARS = 1_500;

interface LibraryCharacter {
  id: string;
  name: string;
  /** Their card, compacted for the planning prompts. */
  card: string;
}

interface LibraryLorebook {
  id: string;
  name: string;
  /** Its enabled entries, compacted for the planning prompts. */
  text: string;
}

export interface CampaignLibrary {
  characters: LibraryCharacter[];
  lorebooks: LibraryLorebook[];
}

function clip(value: string, max: number): string {
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))].slice(0, MAX_PICKS);
}

function cardText(record: JsonRecord): { name: string; card: string } {
  const data = Object.keys(parseRecord(record.data)).length > 0 ? parseRecord(record.data) : record;
  const extensions = parseRecord(data.extensions);
  const name = readString(data.name).trim() || readString(record.name).trim() || "Unnamed";
  const parts: Array<[string, unknown]> = [
    ["Description", data.description],
    ["Appearance", extensions.appearance],
    ["Personality", data.personality],
    ["Backstory", extensions.backstory],
    ["Scenario", data.scenario],
    ["How they talk (examples)", data.mes_example],
  ];
  const card = parts
    .map(([label, value]) => [label, clip(readString(value), FIELD_CHARS)] as const)
    .filter(([, value]) => value.length > 0)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
  return { name, card: clip(card.replaceAll("{{char}}", name), CHARACTER_CHARS) };
}

interface BookLine {
  name: string;
  line: string;
  /** Lower goes in first when the book has to be cut. */
  rank: number;
}

/** True when `phrase` appears as whole words in `text` (both already normalized). */
function hasWords(text: string, phrase: string): boolean {
  return phrase.length >= 3 && ` ${text} `.includes(` ${phrase} `);
}

/**
 * A book's enabled entries in book order, ranked for cutting: always-on entries first, then the ones the ask or a
 * picked character's name brings up, then the ones that mention a picked character, then the rest.
 */
function bookLines(entries: readonly JsonRecord[], wanted: string, characterNames: readonly string[]): BookLine[] {
  const lines: BookLine[] = [];
  for (const entry of entries) {
    if (!boolish(entry.enabled, true)) continue;
    const content = clip(readString(entry.content), ENTRY_CHARS);
    if (!content) continue;
    const name = readString(entry.name).trim() || "Entry";
    const keys = [name, ...(Array.isArray(entry.keys) ? entry.keys.map((key) => readString(key)) : [])].map(
      normalizedName,
    );
    const text = normalizedName(content);
    const rank = boolish(entry.constant, false)
      ? 0
      : keys.some((key) => hasWords(wanted, key))
        ? 1
        : characterNames.some((character) => hasWords(text, character))
          ? 2
          : 3;
    lines.push({ name, line: `- ${name}: ${content}`, rank });
  }
  return lines;
}

function lineChars(lines: readonly BookLine[]): number {
  return lines.reduce((total, line) => total + line.line.length + 1, 0);
}

/**
 * The book as prompt text within `budget`. A book that doesn't fit keeps its best-ranked entries (in book order) and
 * names the rest, so the planner knows they exist instead of inventing its own versions.
 */
function lorebookText(lines: readonly BookLine[], budget: number): string {
  if (lineChars(lines) <= budget) return lines.map((line) => line.line).join("\n");
  const kept = new Set<number>();
  let used = 0;
  const byRank = lines.map((_, index) => index).sort((a, b) => lines[a]!.rank - lines[b]!.rank || a - b);
  for (const index of byRank) {
    const size = lines[index]!.line.length + 1;
    if (used + size > budget) continue;
    kept.add(index);
    used += size;
  }
  const leftOut = lines.filter((_, index) => !kept.has(index)).map((line) => line.name);
  return [
    ...lines.filter((_, index) => kept.has(index)).map((line) => line.line),
    clip(
      `Also in this lorebook, left out here for space (they are part of the world; never invent replacements for them): ${leftOut.join("; ")}`,
      LEFT_OUT_CHARS,
    ),
  ].join("\n");
}

/** Splits `total` so small books get all they need and the big ones share what's left evenly. */
function shareBudget(needs: readonly number[], total: number): number[] {
  const shares = needs.map(() => 0);
  const smallestFirst = needs.map((_, index) => index).sort((a, b) => needs[a]! - needs[b]!);
  let left = total;
  smallestFirst.forEach((index, done) => {
    shares[index] = Math.min(needs[index]!, Math.floor(left / (smallestFirst.length - done)));
    left -= shares[index]!;
  });
  return shares;
}

/**
 * Reads the picked characters and lorebooks. A pick that no longer exists fails with its name, not silently. The ask
 * decides which lorebook entries go first when the books are too big to send whole.
 */
export async function loadCampaignLibrary(
  storage: StorageGateway,
  picks: { characterIds?: readonly string[]; lorebookIds?: readonly string[]; ask?: string },
): Promise<CampaignLibrary> {
  const [characters, books] = await Promise.all([
    Promise.all(
      uniqueIds(picks.characterIds ?? []).map(async (id) => {
        const row = await storage.get<unknown>("characters", id);
        if (!isRecord(row)) throw userFacingError("One of the picked characters no longer exists. Pick again.");
        return { id, ...cardText(row) };
      }),
    ),
    Promise.all(
      uniqueIds(picks.lorebookIds ?? []).map(async (id) => {
        const row = await storage.get<unknown>("lorebooks", id);
        if (!isRecord(row)) throw userFacingError("One of the picked lorebooks no longer exists. Pick again.");
        const entries = (await storage.listLorebookEntries<unknown>(id)).filter(isRecord);
        return { id, name: readString(row.name).trim() || "Untitled lorebook", entries };
      }),
    ),
  ]);
  // "Pierrot (Pro Dom)" is called Pierrot in the world's entries.
  const characterNames = characters.map((character) => normalizedName(character.name.replace(/\([^)]*\)/g, " ")));
  const wanted = normalizedName([picks.ask ?? "", ...characters.map((character) => character.name)].join(" "));
  const lines = books.map((book) => bookLines(book.entries, wanted, characterNames));
  const budgets = shareBudget(lines.map(lineChars), LOREBOOK_CHARS);
  const lorebooks = books.map((book, index) => ({
    id: book.id,
    name: book.name,
    text: lorebookText(lines[index]!, budgets[index]!),
  }));
  return { characters, lorebooks };
}

/** The planning prompts' section on the player's own material; empty when there is none. */
export function libraryPromptLines(library: CampaignLibrary): string[] {
  const lines: string[] = [];
  if (library.characters.length > 0) {
    lines.push(
      "",
      "The player's own characters. They asked for these exact characters: use them as written, with the same names, looks, voices, personalities and histories. Put each one in the cast under the same name, make them central, and build the plot around who they already are. Add new cast only around them.",
      ...library.characters.map((character) => `### ${character.name}\n${character.card}`),
    );
  }
  if (library.lorebooks.length > 0) {
    lines.push(
      "",
      "The player's world, from their own lorebooks. Set the campaign in this world and never contradict it; reuse its places, groups and facts instead of inventing replacements.",
      ...library.lorebooks.map((lorebook) => `### ${lorebook.name}\n${lorebook.text || "(no entries)"}`),
    );
  }
  return lines;
}

function normalizedName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Library rows whose name matches one of `names` (case and punctuation ignored; an exact name wins over a name that
 * only starts the same way). Names that match nothing come back in `missing`.
 */
export function matchLibraryNames(
  rows: ReadonlyArray<{ id: string; name: string }>,
  names: readonly string[],
): { ids: string[]; missing: string[] } {
  const ids: string[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const wanted = normalizedName(name);
    if (!wanted) continue;
    const exact = rows.find((row) => normalizedName(row.name) === wanted);
    const prefix = exact ?? rows.find((row) => normalizedName(row.name).startsWith(`${wanted} `));
    if (prefix) {
      if (!ids.includes(prefix.id)) ids.push(prefix.id);
    } else {
      missing.push(name);
    }
  }
  return { ids: ids.slice(0, MAX_PICKS), missing };
}

/** Finds the named characters and lorebooks in the library, for requests that only name them. */
export async function findLibraryPicks(
  storage: StorageGateway,
  names: { characters: readonly string[]; lorebooks: readonly string[] },
): Promise<{ characterIds: string[]; lorebookIds: string[]; missing: string[] }> {
  const rowsOf = async (entity: "characters" | "lorebooks") =>
    (await storage.list<unknown>(entity))
      .filter(isRecord)
      .map((row) => ({
        id: readString(row.id).trim(),
        name: readString(parseRecord(row.data).name).trim() || readString(row.name).trim(),
      }))
      .filter((row) => row.id && row.name);
  const [characters, lorebooks] = await Promise.all([
    names.characters.length > 0 ? rowsOf("characters") : [],
    names.lorebooks.length > 0 ? rowsOf("lorebooks") : [],
  ]);
  const characterMatch = matchLibraryNames(characters, names.characters);
  const lorebookMatch = matchLibraryNames(lorebooks, names.lorebooks);
  return {
    characterIds: characterMatch.ids,
    lorebookIds: lorebookMatch.ids,
    missing: [...characterMatch.missing, ...lorebookMatch.missing],
  };
}
