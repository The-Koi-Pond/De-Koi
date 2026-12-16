import type { StorageGateway } from "../../../capabilities/storage";
import { parseRecord, readString, stringArray, type JsonRecord } from "../../../generation/runtime-records";
import { loadContinuityDirectorSource } from "../continuity-director/continuity-director-source";

/** What the coach reads: only what is on the page, never a campaign's hidden plan. */
export interface CoachSource {
  chatId: string;
  chatConnectionId: string | null;
  personaName: string;
  personaDescription: string;
  characters: Array<{ name: string; description: string }>;
  transcript: Array<{ role: "user" | "assistant" | "narrator"; content: string }>;
  openThreads: string[];
}

const DESCRIPTION_CHARS = 600;
const MAX_CHARACTERS = 8;
const MAX_THREADS = 8;
const TRANSCRIPT_MESSAGES = 16;

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit).trimEnd()}…` : trimmed;
}

function description(row: JsonRecord | null): string {
  if (!row) return "";
  return clip(readString(parseRecord(row.data).description) || readString(row.description), DESCRIPTION_CHARS);
}

async function readRow(storage: StorageGateway, entity: "characters" | "personas", id: string) {
  return storage.get<JsonRecord>(entity, id).catch(() => null);
}

/**
 * Loads a Roleplay chat's scene for the coach. Throws the Continuity Director source's errors for a
 * missing chat or a chat that isn't a roleplay. Reads no chat metadata.
 */
export async function loadCoachSource(storage: StorageGateway, chatId: string): Promise<CoachSource> {
  const source = await loadContinuityDirectorSource(storage, chatId, { transcriptLimit: TRANSCRIPT_MESSAGES });
  const characterIds = stringArray(source.chat.characterIds).slice(0, MAX_CHARACTERS);
  const personaId = readString(source.chat.personaId).trim();
  const [characterRows, personaRow] = await Promise.all([
    Promise.all(characterIds.map((id) => readRow(storage, "characters", id))),
    personaId ? readRow(storage, "personas", personaId) : Promise.resolve(null),
  ]);

  const threads = new Set<string>();
  for (const item of source.story) {
    for (const hook of item.unresolvedHooks) if (hook.trim()) threads.add(hook.trim());
  }

  return {
    chatId,
    chatConnectionId: source.writerConnectionId,
    personaName: source.personaNames[0] ?? "",
    personaDescription: description(personaRow),
    characters: characterIds.map((id, index) => ({
      name: source.characterNames[index] ?? id,
      description: description(characterRows[index] ?? null),
    })),
    transcript: source.transcript.map(({ role, content }) => ({ role, content })),
    openThreads: [...threads].slice(0, MAX_THREADS),
  };
}
