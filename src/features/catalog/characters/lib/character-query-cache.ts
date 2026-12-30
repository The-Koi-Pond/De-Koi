import type { QueryClient } from "@tanstack/react-query";

import { isRecord } from "../../../../engine/shared/value-readers";
import { characterKeys } from "../query-keys";
import { characterAvatarUrl, type CharacterAvatarSource } from "./character-avatar-url";

type CharacterCacheReaderWriter = Pick<QueryClient, "getQueryData" | "setQueryData">;
type CharacterCacheInvalidator = Pick<QueryClient, "invalidateQueries">;
type CharacterCacheRemover = Pick<QueryClient, "getQueryData" | "setQueryData" | "removeQueries" | "invalidateQueries">;

export function normalizeCharacterAvatarFields<T>(character: T): T {
  if (!isRecord(character)) return character;
  const avatarPath = characterAvatarUrl(character as CharacterAvatarSource);
  const hasAvatarPath = Object.prototype.hasOwnProperty.call(character, "avatarPath");
  const currentAvatarPath = character.avatarPath as string | null | undefined;
  if (hasAvatarPath && currentAvatarPath === avatarPath) return character;
  return { ...character, avatarPath } as T;
}

function collectionQueryKeys() {
  return [
    characterKeys.list(),
    characterKeys.summaries(),
    characterKeys.librarySummaries(),
    characterKeys.panelSummaries(),
  ] as const;
}

function extractCharacterRecord(result: unknown): Record<string, unknown> | null {
  if (!isRecord(result)) return null;
  const candidate = isRecord(result.character) ? result.character : result;
  if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) return null;
  return candidate;
}

function upsertRecordInArray(current: unknown, record: Record<string, unknown>, id: string): unknown {
  if (!Array.isArray(current)) return current;
  const index = current.findIndex((item) => isRecord(item) && item.id === id);
  if (index === -1) {
    return [record, ...current];
  }
  const next = [...current];
  next[index] = record;
  return next;
}

export function invalidateCharacterCollectionQueries(queryClient: CharacterCacheInvalidator): void {
  for (const queryKey of collectionQueryKeys()) {
    void queryClient.invalidateQueries({ queryKey });
  }
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
}

export function cacheCharacterListRecordFromResult(queryClient: CharacterCacheReaderWriter, result: unknown): boolean {
  const rawRecord = extractCharacterRecord(result);
  if (!rawRecord) return false;

  const id = rawRecord.id as string;
  const normalized = normalizeCharacterAvatarFields(rawRecord);

  let updatedAnyCollection = false;
  for (const queryKey of collectionQueryKeys()) {
    if (Array.isArray(queryClient.getQueryData(queryKey))) {
      updatedAnyCollection = true;
      queryClient.setQueryData(queryKey, (current: unknown) => upsertRecordInArray(current, normalized, id));
    }
  }

  queryClient.setQueryData(characterKeys.detail(id), normalized);
  queryClient.setQueryData(characterKeys.summaryDetail(id), normalized);

  return updatedAnyCollection;
}

export function removeCachedCharacterRecord(queryClient: CharacterCacheRemover, id: string): void {
  for (const queryKey of collectionQueryKeys()) {
    if (Array.isArray(queryClient.getQueryData(queryKey))) {
      queryClient.setQueryData(queryKey, (current: unknown) =>
        Array.isArray(current) ? current.filter((item) => !(isRecord(item) && item.id === id)) : current,
      );
    }
  }

  queryClient.removeQueries({ queryKey: characterKeys.detail(id) });
  queryClient.removeQueries({ queryKey: characterKeys.summaryDetail(id) });
  queryClient.removeQueries({ queryKey: characterKeys.gallery(id) });
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
}

export function refreshCharacterCollectionAfterMutation(
  queryClient: CharacterCacheReaderWriter & CharacterCacheInvalidator,
  result?: unknown,
): void {
  const updated = cacheCharacterListRecordFromResult(queryClient, result);
  if (!updated) {
    invalidateCharacterCollectionQueries(queryClient);
    return;
  }
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
}

export function invalidateCharacterRecordQueries(
  queryClient: CharacterCacheInvalidator,
  id: string,
  options: { includeVersions?: boolean; includeCollections?: boolean } = {},
): void {
  const { includeVersions = false, includeCollections = true } = options;
  if (includeCollections) {
    invalidateCharacterCollectionQueries(queryClient);
  }
  void queryClient.invalidateQueries({ queryKey: characterKeys.detail(id) });
  void queryClient.invalidateQueries({ queryKey: characterKeys.summaryDetail(id) });
  if (includeVersions) {
    void queryClient.invalidateQueries({ queryKey: characterKeys.versions(id) });
  }
}
