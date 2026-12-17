import type { StorageGateway } from "../../capabilities/storage";
import type { FanficRequest, FanficState } from "../../contracts/types/fanfic";
import { isRecord, parseRecord, readString } from "../../generation/runtime-records";
import { readFanficState, withSavedFanficRequest } from "./request";

export interface SaveFanficRequestInput {
  chatId: string;
  request: FanficRequest;
  connectionId: string | null;
  characterIds: string[];
  /** Lorebooks the requester picked for this fic (`metadata.activeLorebookIds`); left alone when omitted. */
  lorebookIds?: string[];
}

class FanficRequestSaveError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown, rollbackFailed: boolean) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      rollbackFailed
        ? `The request could not be saved (${reason}), and the chat's connection and linked characters could not be restored. Check them in the sidebar before trying again.`
        : `The request could not be saved (${reason}). Nothing was changed; try again.`,
    );
    this.name = "FanficRequestSaveError";
    this.cause = cause;
  }
}

function stringIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

/**
 * Saves a submitted request as one unit: the chat's connection and linked cards, then `metadata.fanfic` with no
 * outline or research (so planning starts over; voice sheets and banned phrases stay, see withSavedFanficRequest)
 * and the picked lorebooks in the same write. If that
 * write fails, the chat's previous connection and cards are put back, so a half-saved submit never reaches planning.
 */
export async function saveFanficRequest(storage: StorageGateway, input: SaveFanficRequestInput): Promise<FanficState> {
  const chat = await storage.get("chats", input.chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "fanfic") throw new Error("Only fanfic chats take a fanfic request.");
  const previous = {
    connectionId: readString(chat.connectionId).trim() || null,
    characterIds: stringIds(chat.characterIds),
  };
  const state = withSavedFanficRequest(readFanficState(parseRecord(chat.metadata)), input.request);

  await storage.update("chats", input.chatId, {
    connectionId: input.connectionId,
    characterIds: input.characterIds,
  });
  try {
    await storage.patchChatMetadata(input.chatId, {
      fanfic: state,
      // A fic made from a chat started from a drafted request; once a request is saved, that draft is done.
      fanficDraftRequest: null,
      ...(input.lorebookIds ? { activeLorebookIds: [...new Set(input.lorebookIds)] } : {}),
    });
  } catch (error) {
    let rollbackFailed = false;
    try {
      await storage.update("chats", input.chatId, previous);
    } catch {
      rollbackFailed = true;
    }
    throw new FanficRequestSaveError(error, rollbackFailed);
  }
  return state;
}
