import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CharacterBehavioralInterpretation,
  CharacterCardVersion,
  CharacterGroup,
  CharacterMemoryPersistence,
} from "../../../../engine/contracts/types/character";
import { isRecord } from "../../../../engine/shared/value-readers";
import { characterApi } from "../../../../shared/api/character-api";
import { galleryApi } from "../../../../shared/api/image-generation-api";
import { resolveGalleryFileUrl } from "../../../../shared/api/local-file-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { storageCommandsApi } from "../../../../shared/api/storage-commands-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import type { CustomKind, CustomTagPatch } from "../../../../shared/lib/custom-emoji";
import { runGalleryUploadBatch } from "../../../../shared/lib/gallery-upload";
import {
  cacheCharacterListRecordFromResult,
  invalidateCharacterCollectionQueries,
  invalidateCharacterRecordQueries,
  normalizeCharacterAvatarFields,
  refreshCharacterCollectionAfterMutation,
  removeCachedCharacterRecord,
} from "../lib/character-query-cache";
import { characterKeys } from "../query-keys";

// Loaded on demand so Zod and character schemas stay out of the initial boot bundle.
const loadCharacterSchemas = () => import("../../../../engine/contracts/schemas/character.schema");

export { characterKeys } from "../query-keys";
export { cacheCharacterListRecordFromResult, invalidateCharacterCollectionQueries } from "../lib/character-query-cache";

type CharacterSummaryData = {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creator?: string;
  creator_notes?: string;
  character_version?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  tags?: string[];
  alternate_greetings?: string[];
  character_book?: unknown;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
};

export interface CharacterSummary {
  id: string;
  memoryPersistence?: CharacterMemoryPersistence;
  data?: CharacterSummaryData;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type CharacterLibrarySummary = CharacterSummary;
export type ChatSurfaceCharacterSummary = CharacterSummary;
export type CharacterPanelSummary = CharacterSummary;

export interface UseCharacterOptions {
  refreshDerivedOnMount?: boolean;
}

export interface CharacterGalleryImage {
  id: string;
  characterId: string;
  filePath: string;
  filename?: string | null;
  prompt: string;
  provider: string;
  model: string;
  width: number | null;
  height: number | null;
  createdAt: string;
  url: string;
  customKind?: CustomKind | null;
  customName?: string | null;
}

type CharacterListProjection = {
  fields: string[];
  fieldSelections: {
    data: string[];
  };
};

const CHARACTER_LIST_FIELDS = [
  "id",
  "memoryPersistence",
  "data",
  "comment",
  "avatarPath",
  "avatarFilePath",
  "avatarFilename",
  "createdAt",
  "updatedAt",
] as const;

const CHARACTER_SUMMARY_OPTIONS: CharacterListProjection = {
  fields: [...CHARACTER_LIST_FIELDS],
  fieldSelections: {
    data: [
      "name",
      "description",
      "personality",
      "scenario",
      "first_mes",
      "mes_example",
      "creator",
      "creator_notes",
      "character_version",
      "system_prompt",
      "post_history_instructions",
      "tags",
      "alternate_greetings",
      "character_book",
      "extensions",
    ],
  },
};

const CHARACTER_LIBRARY_SUMMARY_OPTIONS: CharacterListProjection = {
  fields: [...CHARACTER_LIST_FIELDS],
  fieldSelections: {
    data: [
      "name",
      "description",
      "personality",
      "creator",
      "character_version",
      "tags",
      "extensions.avatarCrop",
      "extensions.fav",
      "extensions.publicProfile",
    ],
  },
};

const CHAT_SURFACE_CHARACTER_SUMMARY_OPTIONS: CharacterListProjection = {
  fields: [...CHARACTER_LIST_FIELDS],
  fieldSelections: {
    data: [
      "name",
      "description",
      "personality",
      "scenario",
      "mes_example",
      "creator",
      "creator_notes",
      "character_version",
      "system_prompt",
      "post_history_instructions",
      "tags",
      "extensions.backstory",
      "extensions.appearance",
      "extensions.avatarCrop",
      "extensions.fav",
      "extensions.conversationStatus",
      "extensions.conversationStatusMessage",
      "extensions.conversationActivity",
      "extensions.conversationAvailabilityExplanation",
      "extensions.conversationAvatar",
      "extensions.nameColor",
      "extensions.dialogueColor",
      "extensions.boxColor",
      "extensions.publicProfile",
      "extensions.musicProfile",
      "extensions.sceneBackgrounds",
      "extensions.startsStaged",
    ],
  },
};

const CHARACTER_PANEL_SUMMARY_OPTIONS: CharacterListProjection = {
  fields: [...CHARACTER_LIST_FIELDS],
  fieldSelections: {
    data: [
      "name",
      "description",
      "personality",
      "creator",
      "character_version",
      "tags",
      "extensions.avatarCrop",
      "extensions.fav",
      "extensions.importMetadata",
      "extensions.nameColor",
      "extensions.publicProfile",
    ],
  },
};

const EMPTY_CHARACTER_SUMMARIES: CharacterSummary[] = [];
const EMPTY_CHAT_SURFACE_SUMMARIES: ChatSurfaceCharacterSummary[] = [];

function dedupeCharacterIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const rawId of ids) {
    const trimmed = typeof rawId === "string" ? rawId.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

async function listProjectedCharacters<T>(options: CharacterListProjection, search?: string): Promise<T[]> {
  const trimmedSearch = search?.trim() ?? "";
  const listOptions = trimmedSearch ? { ...options, search: trimmedSearch } : options;
  const rows = await storageApi.list<T>("characters", listOptions);
  return rows.map(normalizeCharacterAvatarFields);
}

async function listProjectedCharactersByIds<T extends { id: string }>(
  ids: readonly string[],
  options: CharacterListProjection,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const rows = await storageApi.list<T>("characters", {
    ...options,
    whereIn: { field: "id", values: [...ids] },
  });
  const byId = new Map<string, T>();
  for (const row of rows) {
    const normalized = normalizeCharacterAvatarFields(row);
    byId.set(normalized.id, normalized);
  }
  const ordered: T[] = [];
  for (const id of ids) {
    const found = byId.get(id);
    if (found) ordered.push(found);
  }
  return ordered;
}

async function getCharacterDetail(id: string): Promise<unknown> {
  return normalizeCharacterAvatarFields(await storageApi.get<unknown>("characters", id));
}

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function normalizeCharacterGalleryImage(image: CharacterGalleryImage): Promise<CharacterGalleryImage> {
  const managedUrl = await resolveGalleryFileUrl(image.filename, image.filePath).catch(() => null);
  return {
    ...image,
    url: managedUrl || readTrimmedString(image.url) || readTrimmedString(image.filePath),
  };
}

export function useCharacterSummaries(enabled = true, search?: string) {
  const trimmedQuery = search?.trim() ?? "";
  return useQuery({
    queryKey: trimmedQuery ? characterKeys.summarySearch(trimmedQuery) : characterKeys.summaries(),
    queryFn: () => listProjectedCharacters<CharacterSummary>(CHARACTER_SUMMARY_OPTIONS, trimmedQuery),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useCharacterLibrarySummaries(enabled = true, search?: string) {
  const trimmedQuery = search?.trim() ?? "";
  return useQuery({
    queryKey: trimmedQuery ? characterKeys.librarySummarySearch(trimmedQuery) : characterKeys.librarySummaries(),
    queryFn: () => listProjectedCharacters<CharacterLibrarySummary>(CHARACTER_LIBRARY_SUMMARY_OPTIONS, trimmedQuery),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useCharacterPanelSummaries(enabled = true, search?: string) {
  const trimmedQuery = search?.trim() ?? "";
  return useQuery({
    queryKey: trimmedQuery ? characterKeys.panelSummarySearch(trimmedQuery) : characterKeys.panelSummaries(),
    queryFn: () => listProjectedCharacters<CharacterPanelSummary>(CHARACTER_PANEL_SUMMARY_OPTIONS, trimmedQuery),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useCharacter(id: string | null, options: UseCharacterOptions = {}) {
  return useQuery({
    queryKey: characterKeys.detail(id ?? ""),
    queryFn: () => getCharacterDetail(id!),
    enabled: !!id,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnMount: options.refreshDerivedOnMount ? "always" : undefined,
  });
}

export function useCharactersByIds(ids: readonly string[], enabled = true) {
  const uniqueIds = useMemo(() => dedupeCharacterIds(ids), [ids]);
  return useQueries({
    queries: uniqueIds.map((id) => ({
      queryKey: characterKeys.detail(id),
      queryFn: () => getCharacterDetail(id),
      enabled: enabled && !!id,
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
    })),
  });
}

export function useCharacterSummariesByIds(ids: readonly string[], enabled = true) {
  const uniqueIds = useMemo(() => dedupeCharacterIds(ids), [ids]);
  const isEnabled = enabled && uniqueIds.length > 0;
  const query = useQuery({
    queryKey: characterKeys.summaryByIds(uniqueIds),
    queryFn: () => listProjectedCharactersByIds<CharacterSummary>(uniqueIds, CHARACTER_SUMMARY_OPTIONS),
    enabled: isEnabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  return {
    ...query,
    data: isEnabled ? (query.data ?? EMPTY_CHARACTER_SUMMARIES) : EMPTY_CHARACTER_SUMMARIES,
  };
}

export function useChatSurfaceCharacterSummariesByIds(ids: readonly string[], enabled = true) {
  const uniqueIds = useMemo(() => dedupeCharacterIds(ids), [ids]);
  const isEnabled = enabled && uniqueIds.length > 0;
  const query = useQuery({
    queryKey: characterKeys.chatSurfaceSummaryByIds(uniqueIds),
    queryFn: () =>
      listProjectedCharactersByIds<ChatSurfaceCharacterSummary>(uniqueIds, CHAT_SURFACE_CHARACTER_SUMMARY_OPTIONS),
    enabled: isEnabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  return {
    ...query,
    data: isEnabled ? (query.data ?? EMPTY_CHAT_SURFACE_SUMMARIES) : EMPTY_CHAT_SURFACE_SUMMARIES,
  };
}

export function useCreateCharacter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const { createCharacterSchema } = await loadCharacterSchemas();
      return storageApi.create("characters", createCharacterSchema.parse(data));
    },
    onSuccess: (created) => {
      refreshCharacterCollectionAfterMutation(qc, created);
    },
  });
}

type UpdateCharacterVariables = {
  id: string;
  data?: Record<string, unknown>;
  comment?: string;
  memoryPersistence?: CharacterMemoryPersistence;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  versionSource?: string;
  versionReason?: string;
  skipVersionSnapshot?: boolean;
};

export function useUpdateCharacter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: UpdateCharacterVariables) => {
      const { updateCharacterSchema } = await loadCharacterSchemas();
      return characterApi.update(id, updateCharacterSchema.parse(data));
    },
    onSuccess: (data, variables) => {
      const updated = cacheCharacterListRecordFromResult(qc, { character: data });
      if (!updated) {
        invalidateCharacterCollectionQueries(qc);
      }
      qc.invalidateQueries({ queryKey: characterKeys.detail(variables.id) });
      qc.invalidateQueries({ queryKey: characterKeys.summaryDetail(variables.id) });
      qc.invalidateQueries({ queryKey: characterKeys.versions(variables.id) });
    },
  });
}

export function useCharacterVersions(id: string | null) {
  return useQuery({
    queryKey: characterKeys.versions(id ?? ""),
    queryFn: () =>
      storageApi.list<CharacterCardVersion>("character-versions", {
        filters: { characterId: id },
        orderBy: "createdAt",
        descending: true,
      }),
    enabled: !!id,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useRestoreCharacterVersion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, versionId }: { id: string; versionId: string }) => characterApi.restoreVersion(id, versionId),
    onSuccess: (_data, variables) => {
      invalidateCharacterRecordQueries(qc, variables.id, { includeVersions: true });
    },
  });
}

export function useDeleteCharacterVersion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ versionId }: { id: string; versionId: string }) =>
      storageApi.delete("character-versions", versionId),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: characterKeys.versions(variables.id) });
    },
  });
}

export function useSetCharacterVersionPinned() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ versionId, pinned }: { characterId: string; versionId: string; pinned: boolean }) =>
      storageApi.update("character-versions", versionId, { pinned }),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: characterKeys.versions(variables.characterId) });
    },
  });
}

export function useUploadAvatar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, avatar }: { id: string; avatar: string }) => characterApi.uploadAvatar(id, avatar),
    onSuccess: (_data, variables) => {
      invalidateCharacterRecordQueries(qc, variables.id, { includeVersions: true });
    },
  });
}

export function useRemoveAvatar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => characterApi.removeAvatar(id),
    onSuccess: (_data, id) => {
      invalidateCharacterRecordQueries(qc, id, { includeVersions: true });
    },
  });
}

export function useDeleteCharacter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("characters", id),
    onSuccess: (result, id) => {
      const deleted = isRecord(result) && result.deleted === true;
      const hasCollectionCache =
        Array.isArray(qc.getQueryData(characterKeys.list())) ||
        Array.isArray(qc.getQueryData(characterKeys.summaries()));
      removeCachedCharacterRecord(qc, id);
      if (!deleted || !hasCollectionCache) {
        invalidateCharacterCollectionQueries(qc);
      }
    },
  });
}

export function useDuplicateCharacter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageCommandsApi.duplicate("characters", id),
    onSuccess: (duplicated) => {
      refreshCharacterCollectionAfterMutation(qc, duplicated);
    },
  });
}

export function useCharacterGalleryImages(characterId: string | null) {
  return useQuery({
    queryKey: characterKeys.gallery(characterId ?? ""),
    queryFn: async () =>
      Promise.all(
        (await storageApi.list<CharacterGalleryImage>("character-gallery", { filters: { characterId } })).map(
          normalizeCharacterGalleryImage,
        ),
      ),
    enabled: !!characterId,
    staleTime: 5 * 60_000,
  });
}

export function useUploadCharacterGalleryImage(characterId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (files: File[]) =>
      runGalleryUploadBatch(files, (file) => galleryApi.uploadCharacter<CharacterGalleryImage>(characterId, file)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: characterKeys.gallery(characterId) });
    },
  });
}

export function useDeleteCharacterGalleryImage(characterId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => storageApi.delete("character-gallery", imageId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: characterKeys.gallery(characterId) });
    },
  });
}

export function useTagCharacterGalleryImage(characterId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ imageId, patch }: { imageId: string; patch: CustomTagPatch }) =>
      storageApi.update("character-gallery", imageId, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: characterKeys.gallery(characterId) });
    },
  });
}

export function useCharacterGroups(enabled = true) {
  return useQuery({
    queryKey: characterKeys.groups,
    queryFn: () => storageApi.list<CharacterGroup>("character-groups", { orderBy: "updatedAt", descending: true }),
    enabled,
  });
}

export function useCreateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; description?: string; characterIds?: string[] }) => {
      const { createGroupSchema } = await loadCharacterSchemas();
      return storageApi.create("character-groups", createGroupSchema.parse(data));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: characterKeys.groups });
    },
  });
}

export function useUpdateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...data
    }: {
      id: string;
      name?: string;
      description?: string;
      characterIds?: string[];
    }) => {
      const { updateGroupSchema } = await loadCharacterSchemas();
      return storageApi.update("character-groups", id, updateGroupSchema.parse(data));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: characterKeys.groups });
    },
  });
}

export function useDeleteGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("character-groups", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: characterKeys.groups });
    },
  });
}
