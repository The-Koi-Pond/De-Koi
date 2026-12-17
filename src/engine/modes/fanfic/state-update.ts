import type { StorageGateway } from "../../capabilities/storage";
import type { FanficState } from "../../contracts/types/fanfic";
import { isRecord, parseRecord } from "../../generation/runtime-records";
import { userFacingError } from "../../shared/user-facing-error";
import { readFanficState } from "./request";

/**
 * Saves one change to the fic's state on top of what storage holds now, not a copy read earlier, so a change saved
 * meanwhile (voice sheets just built, an edit on another device) isn't written over. `update` gets the latest state.
 */
export async function updateFanficState(
  storage: StorageGateway,
  chatId: string,
  update: (latest: FanficState) => FanficState,
): Promise<FanficState> {
  const chat = await storage.get("chats", chatId);
  const latest = isRecord(chat) ? readFanficState(parseRecord(chat.metadata)) : null;
  if (!latest) throw userFacingError("This fic's request is gone. Fill it in again, then try that again.");
  const next = update(latest);
  await storage.patchChatMetadata(chatId, { fanfic: next });
  return next;
}
