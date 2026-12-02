// Versions of a reply the player swiped away: what they say no to without typing anything.
import type { StorageGateway } from "../../../capabilities/storage";
import { parseRecord, readString, type JsonRecord } from "../../../generation/runtime-records";
import { readCampaign } from "./campaign-state";

/** The message fields that list a reply's versions, without their stored prompts. */
export const SWIPE_FIELDS = ["activeSwipeIndex", "swipePreviews"] as const;

function versions(message: JsonRecord): string[] {
  const previews = Array.isArray(message.swipePreviews) ? message.swipePreviews : [];
  return previews.map((preview) => readString(parseRecord(preview).content).trim());
}

/** The texts of every version of a reply but the kept one, oldest first. */
export function rejectedReplies(message: JsonRecord): string[] {
  const kept = readString(message.content).trim();
  const active = Number(message.activeSwipeIndex ?? 0);
  return versions(message).filter((text, index) => index !== active && text && text !== kept);
}

/** How many versions of `messageId` a redo of it throws away; 0 when nothing is redone or no campaign is playing. */
export async function thrownAwayVersions(
  storage: StorageGateway,
  metadata: unknown,
  messageId: string,
): Promise<number> {
  if (!messageId || readCampaign(metadata)?.status !== "playing") return 0;
  const message = await storage.getChatMessage<JsonRecord>(messageId, {
    fields: ["id", "role", "content", ...SWIPE_FIELDS],
  });
  if (!message || readString(message.role).trim() !== "assistant") return 0;
  return Math.max(1, versions(message).filter(Boolean).length);
}
