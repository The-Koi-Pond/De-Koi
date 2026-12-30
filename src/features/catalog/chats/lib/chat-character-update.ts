import { deriveChatTitle } from "../../../../engine/entities/chat-title";
import { normalizeChatCharacterIds } from "../../../../shared/lib/chat-display";

export type CharacterMembershipChatUpdate = Record<string, unknown> & {
  characterIds?: unknown;
  name?: unknown;
};

type CharacterNameLoader = (id: string) => Promise<string | null | undefined>;

async function resolveAllCharacterNames(
  ids: readonly string[],
  loadCharacterName: CharacterNameLoader,
  cache: Map<string, string | null>,
): Promise<string[] | null> {
  const names: string[] = [];
  for (const id of ids) {
    let resolved = cache.get(id);
    if (resolved === undefined) {
      try {
        const loaded = await loadCharacterName(id);
        resolved = typeof loaded === "string" && loaded.trim() ? loaded.trim() : null;
      } catch {
        resolved = null;
      }
      cache.set(id, resolved);
    }
    if (!resolved) return null;
    names.push(resolved);
  }
  return names;
}

export async function completeCharacterTitleUpdate<TUpdate extends CharacterMembershipChatUpdate>(
  update: TUpdate,
  currentChatRecord: Record<string, unknown> | null | undefined,
  loadCharacterName: CharacterNameLoader,
): Promise<TUpdate> {
  if (!("characterIds" in update) || "name" in update || update.characterIds === undefined) {
    return update;
  }
  if (!currentChatRecord || typeof currentChatRecord.name !== "string") {
    return update;
  }

  const mode = typeof currentChatRecord.mode === "string" ? currentChatRecord.mode : undefined;
  const currentName = currentChatRecord.name.trim();
  const nameCache = new Map<string, string | null>();

  let isAutomaticTitle = currentName === "";
  if (!isAutomaticTitle) {
    const previousIds = normalizeChatCharacterIds(currentChatRecord.characterIds);
    const previousNames =
      previousIds.length === 0 ? [] : await resolveAllCharacterNames(previousIds, loadCharacterName, nameCache);
    if (!previousNames) return update;
    isAutomaticTitle = currentName === deriveChatTitle(mode, previousNames);
  }

  if (!isAutomaticTitle) return update;

  const nextIds = normalizeChatCharacterIds(update.characterIds);
  const nextNames = nextIds.length === 0 ? [] : await resolveAllCharacterNames(nextIds, loadCharacterName, nameCache);
  if (!nextNames) return update;

  return {
    ...update,
    name: deriveChatTitle(mode, nextNames),
  };
}
