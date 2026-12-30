import type { QueryClient } from "@tanstack/react-query";

import { isRecord } from "../../../../engine/shared/value-readers";
import { characterKeys } from "../query-keys";
import { characterAvatarUrl, type CharacterAvatarSource } from "./character-avatar-url";

type CharacterCacheRecord = Record<string, unknown> & { id: string };
type InvalidateClient = Pick<QueryClient, "invalidateQueries">;
type ReadWriteCacheClient = Pick<QueryClient, "getQueryData" | "setQueryData">;

function getCharacterCollectionKeys() {
  return [
    characterKeys.list(),
    characterKeys.summaries(),
    characterKeys.librarySummaries(),
    characterKeys.panelSummaries(),
  ] as const;
}

function isCharacterCacheRecord(value: unknown): value is CharacterCacheRecord {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0;
}

function invalidateCharacterSummaryQueries(queryClient: InvalidateClient): void {
  void queryClient.invalidateQueries({ queryKey: characterKeys.summaries() });
  void queryClient.invalidateQueries({ queryKey: characterKeys.librarySummaries() });
  void queryClient.invalidateQueries({ queryKey: characterKeys.panelSummaries() });
}

export function normalizeCharacterAvatarFields<T>(character: T): T {
  if (!isRecord(character)) return character;
  const avatarPath = characterAvatarUrl(character as CharacterAvatarSource);
  if (Object.prototype.hasOwnProperty.call(character, "avatarPath") && character.avatarPath === avatarPath) {
    return character;
  }
  return {
    ...character,
    avatarPath,
  } as T;
}

export function invalidateCharacterCollectionQueries(queryClient: InvalidateClient): void {
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
  void queryClient.invalidateQueries({ queryKey: characterKeys.list() });
  invalidateCharacterSummaryQueries(queryClient);
}

export function cacheCharacterListRecordFromResult(queryClient: ReadWriteCacheClient, result: unknown): boolean {
  if (!isRecord(result)) return false;
  const record = normalizeCharacterAvatarFields(result.character);
  if (!isCharacterCacheRecord(record)) return false;

  let updated = false;
  for (const key of getCharacterCollectionKeys()) {
    const cached = queryClient.getQueryData(key);
    if (!Array.isArray(cached)) continue;
    updated = true;
    queryClient.setQueryData(key, (current: unknown) => {
      if (!Array.isArray(current)) return current;
      const existingIndex = current.findIndex((item) => isRecord(item) && item.id === record.id);
      if (existingIndex === -1) {
        return [record, ...current];
      }
      const existing = current[existingIndex];
      const merged = isRecord(existing) ? { ...existing, ...record } : record;
      return current.map((item, index) => (index === existingIndex ? merged : item));
    });
  }

  queryClient.setQueryData(characterKeys.detail(record.id), record);
  queryClient.setQueryData(characterKeys.summaryDetail(record.id), record);

  return updated;
}

export function removeCachedCharacterRecord(
  queryClient: ReadWriteCacheClient & Pick<QueryClient, "removeQueries" | "invalidateQueries">,
  id: string,
): void {
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
  for (const key of getCharacterCollectionKeys()) {
    if (!Array.isArray(queryClient.getQueryData(key))) continue;
    queryClient.setQueryData(key, (current: unknown) => {
      if (!Array.isArray(current)) return current;
      return current.filter((item) => !(isRecord(item) && item.id === id));
    });
  }
  queryClient.removeQueries({ queryKey: characterKeys.detail(id) });
  queryClient.removeQueries({ queryKey: characterKeys.summaryDetail(id) });
  invalidateCharacterSummaryQueries(queryClient);
}

export function refreshCharacterCollectionAfterMutation(
  queryClient: ReadWriteCacheClient & InvalidateClient,
  result: unknown,
): void {
  void queryClient.invalidateQueries({ queryKey: characterKeys.presence() });
  const updated = cacheCharacterListRecordFromResult(queryClient, { character: result });
  if (!updated) {
    invalidateCharacterCollectionQueries(queryClient);
    return;
  }
  invalidateCharacterSummaryQueries(queryClient);
}

export function invalidateCharacterRecordQueries(
  queryClient: InvalidateClient,
  id: string,
  options?: { includeVersions?: boolean },
): void {
  invalidateCharacterCollectionQueries(queryClient);
  void queryClient.invalidateQueries({ queryKey: characterKeys.detail(id) });
  void queryClient.invalidateQueries({ queryKey: characterKeys.summaryDetail(id) });
  if (options?.includeVersions) {
    void queryClient.invalidateQueries({ queryKey: characterKeys.versions(id) });
  }
}
