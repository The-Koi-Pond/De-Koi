import { parseRecord, readString, stringArray } from "./runtime-records";

type ActiveCharactersChat = {
  characterIds?: unknown;
  metadata?: unknown;
};

export function activeCharacterIds(chat: ActiveCharactersChat | null | undefined): string[] {
  const characterIds = stringArray(chat?.characterIds);
  if (characterIds.length === 0) return [];
  const inactiveIds = new Set(stringArray(parseRecord(chat?.metadata).inactiveCharacterIds));
  if (inactiveIds.size === 0) return characterIds;
  return characterIds.filter((id) => !inactiveIds.has(id));
}

export function assertRequestedCharacterIsActive(
  chat: ActiveCharactersChat | null | undefined,
  characterId: unknown,
): void {
  const requestedId = readString(characterId).trim();
  if (!requestedId) return;
  const characterIds = stringArray(chat?.characterIds);
  if (!characterIds.includes(requestedId)) return;
  const inactiveIds = new Set(stringArray(parseRecord(chat?.metadata).inactiveCharacterIds));
  if (inactiveIds.has(requestedId)) {
    throw new Error("This character is inactive in this group chat. Mark them active before generating a reply.");
  }
}

export function assertChatHasActiveCharacters(chat: ActiveCharactersChat | null | undefined): void {
  const characterIds = stringArray(chat?.characterIds);
  if (characterIds.length > 0 && activeCharacterIds(chat).length === 0) {
    throw new Error("At least one character must be active before generating a reply.");
  }
}
