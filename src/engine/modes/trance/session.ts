// ──────────────────────────────────────────────
// Trance mode: playing a session and saving what happened
// ──────────────────────────────────────────────
import type { StorageGateway } from "../../capabilities/storage";
import type { TranceAfter, TrancePhase, TranceRequest, TranceState } from "../../contracts/types/trance";
import { isRecord, parseRecord, readString } from "../../generation/runtime-records";
import { userFacingError } from "../../shared/user-facing-error";
import { createTranceState, readTranceState, tranceChapters, withTranceRun } from "./request";

/**
 * Affirming words: pressing the button is a small yes, so the words follow the session, agreement while going down
 * and waking words on the way up (Nimja's style). Some people find being told what they feel pulls them out, so
 * quiet words that claim nothing are the default.
 */
const AFFIRMING_WORDS: Record<"down" | "wake" | "sleep" | "exit", readonly string[]> = {
  down: ["Yes", "Yes...", "Mmmm...", "So nice", "Feels nice"],
  wake: ["Slowly waking", "More aware", "Almost awake", "Feeling brighter"],
  sleep: ["Mmmm...", "Drifting", "So heavy", "Sleepy"],
  exit: ["Okay", "Coming up", "More aware", "Almost awake"],
};

const AFFIRMING_PRETALK = ["Okay", "Yes", "Ready"];

/** Words that only mean "go on": they say nothing about how the listener feels. */
const QUIET_WORDS = ["Go on", "Okay", "Next"];

/** "quiet" never names a feeling; "affirming" uses Nimja-style agreement words. */
export type TranceButtonStyle = "quiet" | "affirming";

function hash(text: string): number {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) value = (value * 31 + text.charCodeAt(index)) >>> 0;
  return value;
}

function buttonWords(phase: TrancePhase | "exit", style: TranceButtonStyle): readonly string[] {
  if (style === "quiet") return QUIET_WORDS;
  if (phase === "pretalk") return AFFIRMING_PRETALK;
  if (phase === "wake" || phase === "sleep" || phase === "exit") return AFFIRMING_WORDS[phase];
  return AFFIRMING_WORDS.down;
}

/**
 * The button word for a line: picked from the line's text so a replay shows the same words, and never the same word
 * as the line before it.
 */
export function tranceButtonLabel(
  phase: TrancePhase | "exit",
  text: string,
  previous: string | null,
  style: TranceButtonStyle,
): string {
  const words = buttonWords(phase, style);
  const start = hash(text) % words.length;
  for (let offset = 0; offset < words.length; offset += 1) {
    const word = words[(start + offset) % words.length]!;
    if (word !== previous) return word;
  }
  return words[start]!;
}

/** Shown when the listener stops outright: no script, just back to the room. */
export const TRANCE_STOP_LINE = "Okay. You're back. Feel your feet, take a full breath, and look around the room.";

export interface SaveTranceRequestInput {
  chatId: string;
  request: TranceRequest;
  connectionId: string | null;
  characterId: string;
  /** Optional full list of selected characters (primary first); defaults to `[characterId]`. */
  characterIds?: string[];
  /** Optional persona to inject as the listener; null/omitted keeps the listener anonymous. */
  personaId?: string | null;
}

/** Names set by the app, not the person: these follow the character(s). */
const AUTO_NAME = /^(?:New (?:Trance|Script)|.+ - (?:Trance|Script))$/;

/** True for an empty name or one the app made ("New Script", "Jester - Script", or legacy Trance names). */
export function isAppMadeTranceName(name: string): boolean {
  return !name.trim() || AUTO_NAME.test(name.trim());
}

/** "Jester - Script" or "Pierrot & Harlequin - Script" when the chat still has an app-made name. */
async function tranceChatName(
  storage: StorageGateway,
  current: string,
  characterIds: readonly string[],
): Promise<string | null> {
  if (!isAppMadeTranceName(current)) return null;
  const rows = await Promise.all(characterIds.map((id) => storage.get("characters", id)));
  const names = rows
    .map((character) => (isRecord(character) ? readString(parseRecord(character.data).name).trim() : ""))
    .filter(Boolean);
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} - Script`;
  if (names.length === 2) return `${names[0]} & ${names[1]} - Script`;
  if (names.length === 3) return `${names[0]}, ${names[1]} & ${names[2]} - Script`;
  return `${names[0]}, ${names[1]} & ${names.length - 2} more - Script`;
}

/** Deduplicates trimmed character IDs, falling back to `[fallbackId]` when `characterIds` is empty. */
export function normalizeTranceCharacterIds(characterIds: readonly string[] | undefined, fallbackId: string): string[] {
  const source = characterIds?.length ? characterIds : [fallbackId];
  return Array.from(new Set(source.map((id) => id.trim()).filter(Boolean)));
}

/**
 * Saves a submitted request as one unit: the chat's connection, characters, optional persona (and app-made name),
 * then a fresh `metadata.trance` with no script (so a new one gets written). If that write fails, the chat's
 * previous connection, characters, persona and name are put back.
 */
export async function saveTranceRequest(storage: StorageGateway, input: SaveTranceRequestInput): Promise<TranceState> {
  const chat = await storage.get("chats", input.chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "trance") throw new Error("Only script sessions take a script request.");
  const previous = {
    name: readString(chat.name),
    connectionId: readString(chat.connectionId).trim() || null,
    characterIds: Array.isArray(chat.characterIds)
      ? chat.characterIds.filter((id): id is string => typeof id === "string")
      : [],
    personaId: readString(chat.personaId).trim() || null,
  };
  const nextCharacterIds = normalizeTranceCharacterIds(input.characterIds, input.characterId);
  const nextPersonaId = input.personaId !== undefined ? readString(input.personaId).trim() || null : previous.personaId;
  const existing = readTranceState(parseRecord(chat.metadata));
  const state: TranceState = { ...createTranceState(input.request), runs: existing?.runs ?? [] };
  const name = await tranceChatName(storage, previous.name, nextCharacterIds);
  await storage.update("chats", input.chatId, {
    connectionId: input.connectionId,
    characterIds: nextCharacterIds,
    personaId: nextPersonaId,
    ...(name ? { name } : {}),
  });
  try {
    // A session made from a chat stops opening on its drafted ideas once a request is saved.
    await storage.patchChatMetadata(input.chatId, { trance: state, tranceDraft: null });
  } catch (error) {
    try {
      await storage.update("chats", input.chatId, previous);
    } catch {
      throw new Error(
        `The session couldn't be saved (${error instanceof Error ? error.message : String(error)}), and the chat's connection and character couldn't be restored. Check them before trying again.`,
      );
    }
    throw error;
  }
  return state;
}

/** Stores how a run went (newest first), read fresh so a run saved from another tab isn't lost. */
export async function recordTranceRun(storage: StorageGateway, chatId: string, run: TranceAfter): Promise<TranceState> {
  const chat = await storage.get("chats", chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  const state = readTranceState(parseRecord(chat.metadata));
  if (!state) throw new Error("This session has no request.");
  const next = withTranceRun(state, run);
  await storage.patchChatMetadata(chatId, { trance: next });
  return next;
}

/** Deletes a chapter from a multi-chapter Script and renumbers the remaining chapters cleanly. */
export async function deleteTranceChapter(
  storage: StorageGateway,
  chatId: string,
  chapterNumber: number,
): Promise<TranceState> {
  const chat = await storage.get("chats", chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  const state = readTranceState(parseRecord(chat.metadata));
  if (!state) throw new Error("This session has no request.");
  const chapters = tranceChapters(state);
  if (chapters.length <= 1) {
    throw userFacingError("You can't delete the only chapter. Use Change settings to start over instead.");
  }
  const remaining = chapters
    .filter((chapter) => chapter.number !== chapterNumber)
    .map((chapter, index) => ({ ...chapter, number: index + 1 }));
  if (remaining.length === chapters.length) {
    throw userFacingError("That chapter isn't in this script any more.");
  }
  const next: TranceState = {
    ...state,
    script: remaining[0]!.script,
    chapters: remaining,
  };
  await storage.patchChatMetadata(chatId, { trance: next });
  return next;
}
