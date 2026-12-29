// ──────────────────────────────────────────────
// Trance mode: sharing a written session as a file
// ──────────────────────────────────────────────
import type { StorageGateway } from "../../capabilities/storage";
import type { TranceRequest, TranceScript, TranceState } from "../../contracts/types/trance";
import { isRecord, parseRecord, readString } from "../../generation/runtime-records";
import { normalizeTranceRequest, normalizeTranceScript, readTranceState } from "./request";
import { isAppMadeTranceName } from "./session";

/** A problem with a shared trance, worded for the person so the screen can show it as is. */
export class TranceShareError extends Error {
  readonly code = "user_facing" as const;

  constructor(message: string) {
    super(message);
    this.name = "TranceShareError";
  }
}

export const NOT_A_SHARED_TRANCE = "That file isn't a shared script. Shared scripts end in .trance.json.";

const TRANCE_SHARE_TYPE = "de-koi-trance";
const TRANCE_SHARE_VERSION = 1;

/**
 * A written session someone can play in their own De-Koi without a model call. It carries the script, the
 * settings it was written for and the guide's name. It never carries how the sharer felt (moods and their own
 * words), what it drew on from their chats, their past runs or their connection.
 */
export interface TranceShareFile {
  type: typeof TRANCE_SHARE_TYPE;
  version: typeof TRANCE_SHARE_VERSION;
  exportedAt: string;
  guideName: string;
  /** Individual cast names when a script includes multiple characters. */
  guideNames?: string[];
  request: TranceRequest;
  script: Pick<TranceScript, "beats" | "lines" | "exits" | "createdAt">;
}

export interface SharedTrance {
  guideName: string;
  guideNames?: string[];
  request: TranceRequest;
  script: TranceScript;
}

export function buildTranceShare(
  state: TranceState,
  guideName: string,
  now: Date,
  guideNames?: readonly string[],
): TranceShareFile {
  if (!state.script) throw new TranceShareError("This session hasn't been written yet, so there's nothing to share.");
  const cleanedGuideNames = (guideNames ?? []).map((name) => name.trim().slice(0, 120)).filter(Boolean);
  return {
    type: TRANCE_SHARE_TYPE,
    version: TRANCE_SHARE_VERSION,
    exportedAt: now.toISOString(),
    guideName: guideName.trim(),
    ...(cleanedGuideNames.length > 1 ? { guideNames: cleanedGuideNames } : {}),
    // What the sharer's own chat held stays private; the script already carries what it drew on.
    request: { ...state.request, moods: [], moodNote: "", basis: "" },
    script: {
      ...(state.script.beats && state.script.beats.length > 0 ? { beats: state.script.beats } : {}),
      lines: state.script.lines,
      exits: state.script.exits,
      createdAt: state.script.createdAt,
    },
  };
}

/** "Jester - Stage Fright.trance.json": the guide and the session's title when it has one. */
export function tranceShareFilename(share: TranceShareFile): string {
  const title = share.request.pitch?.title ?? "Script";
  const base = [share.guideName, title]
    .filter(Boolean)
    .join(" - ")
    .split("")
    .filter((character) => character.charCodeAt(0) >= 32)
    .join("")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .trim();
  return `${base || "Script"}.trance.json`;
}

/** Reads a shared session file. Throws a message meant for the person when the file isn't one. */
export function parseTranceShare(value: unknown): SharedTrance {
  if (!isRecord(value) || value.type !== TRANCE_SHARE_TYPE) {
    throw new TranceShareError(NOT_A_SHARED_TRANCE);
  }
  if (value.version !== TRANCE_SHARE_VERSION) {
    throw new TranceShareError("That shared script was made by a newer De-Koi. Update De-Koi and open it again.");
  }
  const script = normalizeTranceScript({ ...parseRecord(value.script), connectionId: null });
  if (!script) throw new TranceShareError("That shared script has no lines to play.");
  const request = { ...normalizeTranceRequest(value.request), moods: [], moodNote: "", basis: "" };
  const guideNames = Array.isArray(value.guideNames)
    ? value.guideNames.map((entry) => readString(entry).trim().slice(0, 120)).filter(Boolean)
    : [];
  return {
    guideName: readString(value.guideName).trim().slice(0, 120),
    ...(guideNames.length > 0 ? { guideNames } : {}),
    request,
    script,
  };
}

/** Library cards matching the script's guide(s) by exact name (case-insensitive), preserving order. */
async function findGuideCharacters(
  storage: StorageGateway,
  guideName: string,
  guideNames?: readonly string[],
): Promise<string[]> {
  const rows = await storage.list<Record<string, unknown>>("characters", {
    fields: ["id", "data"],
    fieldSelections: { data: ["name"] },
  });
  const byLowerName = new Map<string, string>();
  for (const row of rows) {
    const id = readString(row.id);
    const name = readString(parseRecord(row.data).name).trim().toLowerCase();
    if (id && name && !byLowerName.has(name)) byLowerName.set(name, id);
  }
  const matchNames = (names: readonly string[]) => {
    const matched: string[] = [];
    const seen = new Set<string>();
    for (const raw of names) {
      const id = byLowerName.get(raw.trim().toLowerCase());
      if (id && !seen.has(id)) {
        seen.add(id);
        matched.push(id);
      }
    }
    return matched;
  };
  if (guideNames && guideNames.length > 0) {
    const matched = matchNames(guideNames);
    if (matched.length > 0) return matched;
  }
  const exact = guideName.trim() ? matchNames([guideName]) : [];
  if (exact.length > 0) return exact;
  // Legacy multi-character share formatted as "A & B" or "A, B & C".
  const split = guideName
    .split(/\s*,\s*|\s+&\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return split.length > 1 ? matchNames(split) : [];
}

/**
 * Puts a shared session into an empty trance chat, ready to play. Matching cards in this library
 * become the chat's characters; otherwise the chat has none and shows the guide's name.
 */
export async function openSharedTrance(
  storage: StorageGateway,
  chatId: string,
  shared: SharedTrance,
): Promise<TranceState> {
  const chat = await storage.get("chats", chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "trance") throw new TranceShareError("Only script sessions can open a shared script.");
  if (readTranceState(parseRecord(chat.metadata))) {
    throw new TranceShareError("This script already has settings. Start a new script to open a shared one.");
  }
  const characterIds = await findGuideCharacters(storage, shared.guideName, shared.guideNames);
  const state: TranceState = {
    version: 1,
    request: shared.request,
    script: shared.script,
    runs: [],
    ...(shared.guideName ? { guideName: shared.guideName } : {}),
  };
  await storage.update("chats", chatId, {
    characterIds,
    ...(shared.guideName && isAppMadeTranceName(readString(chat.name)) ? { name: `${shared.guideName} - Script` } : {}),
  });
  await storage.patchChatMetadata(chatId, { trance: state });
  return state;
}
