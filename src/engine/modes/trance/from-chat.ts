// ──────────────────────────────────────────────
// Trance mode: a session made from a chat, roleplay, fic or script
// ──────────────────────────────────────────────
// The source's model reads it and suggests three sessions in its character(s)' voice, each drawn from what happened
// there. A new trance session opens on those ideas with those characters; the person picks one (or tweaks it, or
// builds their own) and nothing is written until then. If a fic or shared script has uncarded characters, cards are
// written from the source and added to the library (rolled back if drafting or saving fails). The source itself is
// left as it is.
import type { LlmGateway } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import { loadPersona } from "../../generation/prompt-assembly";
import { isRecord, parseRecord, readString, type JsonRecord } from "../../generation/runtime-records";
import {
  createDraftedCharacterCards,
  draftCharacterCardsFromSource,
  readSourceUncardedNames,
  readSourceVoiceHints,
} from "../../shared/source-cast";
import { sourceConnectionId, sourceTranscriptBudget } from "../../shared/text/chat-source";
import { userFacingError } from "../../shared/user-facing-error";
import { suggestTrancePitches, type TrancePitch } from "./pitches";
import { normalizeTranceRequest, readTranceState } from "./request";
import { isAppMadeTranceName } from "./session";
import { loadTranceSourceContext, TRANCE_SOURCE_MODES, type TranceSource } from "./source";

/** The ideas a session made from a chat opens on, until a request is saved (`metadata.tranceDraft`). */
export function readTranceDraftPitches(metadata: unknown): TrancePitch[] {
  const raw = parseRecord(parseRecord(metadata).tranceDraft);
  if (raw.version !== 1 || !Array.isArray(raw.pitches)) return [];
  return raw.pitches.flatMap((item): TrancePitch[] => {
    if (!isRecord(item)) return [];
    const request = normalizeTranceRequest(item.request);
    const title = readString(item.title).trim();
    return title && request.pitch ? [{ title, summary: readString(item.summary).trim(), request }] : [];
  });
}

/** The character ids on a chat, in order. */
function chatCharacterIds(chat: JsonRecord): string[] {
  return Array.isArray(chat.characterIds)
    ? chat.characterIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
}

function activeLorebookIds(chat: JsonRecord): string[] {
  const raw = parseRecord(chat.metadata).activeLorebookIds;
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function formatScriptTitle(names: readonly string[]): string {
  const clean = names.map((name) => name.trim()).filter(Boolean);
  if (clean.length === 0) return "New Script";
  if (clean.length === 1) return `${clean[0]} - Script`;
  if (clean.length === 2) return `${clean[0]} & ${clean[1]} - Script`;
  if (clean.length === 3) return `${clean[0]}, ${clean[1]} & ${clean[2]} - Script`;
  return `${clean[0]}, ${clean[1]} & ${clean.length - 2} more - Script`;
}

async function characterNamesByIds(
  storage: StorageGateway,
  ids: readonly string[],
): Promise<Array<{ id: string; name: string }>> {
  const rows = await Promise.all(ids.map((id) => storage.get("characters", id).catch(() => null)));
  return rows.flatMap((row, index) => {
    if (!isRecord(row)) return [];
    const name = readString(parseRecord(row.data).name).trim() || readString(row.name).trim();
    return [{ id: ids[index]!, name }];
  });
}

export interface TranceFromChatInput {
  chatId: string;
  /** Single guide character id (legacy/simple selection). */
  characterId?: string | null;
  /** Explicit multi-character cast ids from the source chat. */
  characterIds?: readonly string[] | null;
  /** Explicit character names (may include uncarded characters from a fic or shared script; cards are created). */
  characterNames?: readonly string[] | null;
}

interface TranceDraftFromChat {
  castIds: string[];
  castNames: string[];
  createdCardIds: string[];
  connectionId: string;
  personaId: string | null;
  activeLorebookIds: string[];
  metadata: { tranceSource: TranceSource; tranceDraft: { version: 1; pitches: TrancePitch[] } };
}

/** Reads the source, creates cards for any selected uncarded characters, and drafts three script ideas from it. */
async function draftFromChat(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: TranceFromChatInput,
  signal: AbortSignal | undefined,
): Promise<TranceDraftFromChat> {
  const chat = await deps.storage.get<JsonRecord>("chats", input.chatId);
  if (!isRecord(chat)) throw userFacingError("That chat is no longer here.");
  const mode = readString(chat.mode).trim();
  if (!TRANCE_SOURCE_MODES.has(mode)) {
    throw userFacingError("Only chats, roleplays, fics and scripts can be turned into a script.");
  }
  if (mode === "fanfic" && readString(chat.ownerChatId).trim()) {
    throw userFacingError("That fic is no longer here.");
  }

  const linkedIds = chatCharacterIds(chat);
  const linked = await characterNamesByIds(deps.storage, linkedIds);
  const linkedById = new Map(linked.map((entry) => [entry.id, entry]));

  const explicitIds = (input.characterIds ?? []).map((id) => id.trim()).filter((id) => id && linkedById.has(id));
  const explicitSingle = input.characterId?.trim();
  const explicitNames = (input.characterNames ?? []).map((name) => name.trim()).filter(Boolean);

  const selectedIds: string[] = [];
  const missingNames: string[] = [];

  if (explicitIds.length > 0 || explicitNames.length > 0) {
    for (const id of explicitIds) {
      if (!selectedIds.includes(id)) selectedIds.push(id);
    }
    for (const name of explicitNames) {
      const matched = linked.find((entry) => sameName(entry.name, name));
      if (matched) {
        if (!selectedIds.includes(matched.id)) selectedIds.push(matched.id);
      } else if (!missingNames.some((entry) => sameName(entry, name))) {
        missingNames.push(name);
      }
    }
  } else if (explicitSingle && linkedById.has(explicitSingle)) {
    selectedIds.push(explicitSingle);
  } else if (linked.length > 0) {
    selectedIds.push(linked[0]!.id);
  } else {
    const uncarded = readSourceUncardedNames(chat);
    if (uncarded.length > 0) missingNames.push(uncarded[0]!);
  }

  if (selectedIds.length === 0 && missingNames.length === 0) {
    throw userFacingError("This chat has no character to guide a script.");
  }

  const explicitPersonaId = readString(chat.personaId).trim();
  const [connectionId, sourcePersona] = await Promise.all([
    sourceConnectionId(deps.storage, chat),
    explicitPersonaId || (mode !== "fanfic" && mode !== "trance")
      ? loadPersona(deps.storage, chat)
      : Promise.resolve(null),
  ]);
  const personaId = explicitPersonaId && sourcePersona ? explicitPersonaId : sourcePersona?.id || null;
  const createdCardIds: string[] = [];
  const castIds = [...selectedIds];
  const castNames = selectedIds.map((id) => linkedById.get(id)?.name ?? "").filter(Boolean);

  try {
    if (missingNames.length > 0) {
      const budget = await sourceTranscriptBudget(deps.storage, connectionId, 2400);
      const sourceContext = await loadTranceSourceContext(deps.storage, input.chatId, budget);
      const draftedCards = await draftCharacterCardsFromSource(
        deps.llm,
        {
          connectionId,
          sourceTitle: sourceContext.name,
          sourceKind: sourceContext.kind,
          names: missingNames,
          voiceHints: readSourceVoiceHints(chat, missingNames),
          transcript: sourceContext.transcript,
        },
        signal,
      );
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const created = await createDraftedCharacterCards(
        deps.storage,
        draftedCards,
        `Written from the ${sourceContext.kind} "${sourceContext.name}".`,
      );
      for (const card of created) {
        createdCardIds.push(card.id);
        castIds.push(card.id);
        castNames.push(card.name);
      }
    }

    const pitches = await suggestTrancePitches(
      deps,
      {
        connectionId,
        characterId: castIds[0]!,
        characterIds: castIds,
        personaId,
        moods: [],
        moodNote: "",
        idea: "",
        sourceChatId: input.chatId,
      },
      signal,
    );
    if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    const source: TranceSource = { version: 1, chatId: input.chatId, mode, name: readString(chat.name) };
    return {
      castIds,
      castNames,
      createdCardIds,
      connectionId,
      personaId,
      activeLorebookIds: activeLorebookIds(chat),
      metadata: { tranceSource: source, tranceDraft: { version: 1, pitches } },
    };
  } catch (error) {
    for (const id of createdCardIds) {
      await deps.storage.delete("characters", id).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Makes a new script session from a chat, roleplay, fic or script, guided by one or more of its characters
 * (the first by default). Returns the new session's chat; it opens on three ideas drawn from the source.
 */
export async function startTranceFromChat(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: TranceFromChatInput,
  options: { signal?: AbortSignal } = {},
): Promise<JsonRecord> {
  const draft = await draftFromChat(deps, input, options.signal);
  try {
    return await deps.storage.create<JsonRecord>("chats", {
      // An app-made name, so it keeps following the guide(s) if they change them on the form.
      name: formatScriptTitle(draft.castNames),
      mode: "trance",
      characterIds: draft.castIds,
      groupId: null,
      folderId: null,
      personaId: draft.personaId,
      promptPresetId: null,
      connectionId: draft.connectionId,
      connectedChatId: null,
      metadata: {
        ...draft.metadata,
        ...(draft.activeLorebookIds.length > 0 ? { activeLorebookIds: draft.activeLorebookIds } : {}),
      },
    });
  } catch (error) {
    for (const id of draft.createdCardIds) {
      await deps.storage.delete("characters", id).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Bases a new, still-empty script session on a chat, roleplay, fic or script ("Start from one of your chats" on the
 * session form): the same three ideas as {@link startTranceFromChat}, put into this session instead of a new one.
 */
export async function baseTranceOnChat(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: { tranceChatId: string } & TranceFromChatInput,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  const session = await deps.storage.get<JsonRecord>("chats", input.tranceChatId);
  if (!isRecord(session) || readString(session.mode) !== "trance") throw userFacingError("This session is gone.");
  if (readTranceState(parseRecord(session.metadata))) {
    throw userFacingError("This session already has settings. Start a new script to base one on a chat.");
  }
  const draft = await draftFromChat(deps, input, options.signal);
  const existingPersonaId = readString(session.personaId).trim() || null;
  try {
    await deps.storage.update("chats", input.tranceChatId, {
      characterIds: draft.castIds,
      connectionId: draft.connectionId,
      ...(!existingPersonaId && draft.personaId ? { personaId: draft.personaId } : {}),
      ...(draft.castNames.length > 0 && isAppMadeTranceName(readString(session.name))
        ? { name: formatScriptTitle(draft.castNames) }
        : {}),
    });
    await deps.storage.patchChatMetadata(input.tranceChatId, {
      ...draft.metadata,
      ...(draft.activeLorebookIds.length > 0 ? { activeLorebookIds: draft.activeLorebookIds } : {}),
    });
  } catch (error) {
    for (const id of draft.createdCardIds) {
      await deps.storage.delete("characters", id).catch(() => undefined);
    }
    throw error;
  }
}
