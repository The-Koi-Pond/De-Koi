import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { boolish } from "../../../../engine/generation/runtime-records";
import { galleryApi } from "../../../../shared/api/image-generation-api";
import { resolveGalleryFileUrl } from "../../../../shared/api/local-file-api";
import { personaApi } from "../../../../shared/api/persona-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { storageCommandsApi } from "../../../../shared/api/storage-commands-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import type { CustomKind, CustomTagPatch } from "../../../../shared/lib/custom-emoji";
import { runGalleryUploadBatch } from "../../../../shared/lib/gallery-upload";
import { personaAvatarUrl, type PersonaAvatarSource } from "../lib/persona-avatar-url";
import { PERSONA_SUMMARY_FIELDS } from "../lib/persona-summary-fields";
import { personaKeys } from "../query-keys";

export { personaKeys } from "../query-keys";

export type PersonaSummary = {
  id: string;
  name?: string;
  comment?: string | null;
  description?: string;
  personality?: string;
  scenario?: string;
  backstory?: string;
  appearance?: string;
  tags?: unknown;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
  isActive?: boolean | string;
  active?: boolean | string;
  createdAt?: string;
  nameColor?: string;
  dialogueColor?: string;
  boxColor?: string;
};

export interface PersonaGalleryImage {
  id: string;
  personaId: string;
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

const PERSONA_STALE_TIME_MS = 5 * 60_000;

const PERSONA_SUMMARY_LIST_OPTIONS = {
  fields: [...PERSONA_SUMMARY_FIELDS],
};

function readTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizePersonaAvatar<T>(row: T): T {
  if (!row || typeof row !== "object") return row;
  const record = row as PersonaAvatarSource & Record<string, unknown>;
  const resolved = personaAvatarUrl(record);
  if (resolved === record.avatarPath) return row;
  return { ...record, avatarPath: resolved } as T;
}

async function listPersonas(): Promise<unknown[]> {
  const rows = await storageApi.list<unknown>("personas");
  return rows.map(normalizePersonaAvatar);
}

async function listPersonaSummaries(): Promise<PersonaSummary[]> {
  const rows = await storageApi.list<PersonaSummary>("personas", PERSONA_SUMMARY_LIST_OPTIONS);
  return rows.map(normalizePersonaAvatar);
}

async function getPersona(id: string): Promise<unknown> {
  return normalizePersonaAvatar(await storageApi.get<unknown>("personas", id));
}

async function getPersonaSummary(id: string): Promise<PersonaSummary | null> {
  return normalizePersonaAvatar(await storageApi.get<PersonaSummary>("personas", id, PERSONA_SUMMARY_LIST_OPTIONS));
}

async function normalizePersonaGalleryImage(image: PersonaGalleryImage): Promise<PersonaGalleryImage> {
  const resolvedUrl = await resolveGalleryFileUrl(image.filename, image.filePath).catch(() => null);
  return {
    ...image,
    url: resolvedUrl || readTrimmed(image.url) || readTrimmed(image.filePath),
  };
}

export function invalidatePersonaCollectionQueries(qc: Pick<QueryClient, "invalidateQueries">): void {
  void qc.invalidateQueries({ queryKey: personaKeys.presence, exact: true });
  void qc.invalidateQueries({ queryKey: personaKeys.list, exact: true });
  void qc.invalidateQueries({ queryKey: personaKeys.summaries, exact: true });
  void qc.invalidateQueries({ queryKey: personaKeys.activeSummary, exact: true });
}

export function usePersonas(enabled = true) {
  return useQuery({
    queryKey: personaKeys.list,
    queryFn: listPersonas,
    enabled,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function usePersonaSummaries(enabled = true) {
  return useQuery({
    queryKey: personaKeys.summaries,
    queryFn: listPersonaSummaries,
    enabled,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function usePersonaSummary(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: personaKeys.summaryDetail(id ?? ""),
    queryFn: () => getPersonaSummary(id!),
    enabled: enabled && !!id,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function usePersona(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: personaKeys.detail(id ?? ""),
    queryFn: () => getPersona(id!),
    enabled: enabled && !!id,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function useActivePersonaSummary(enabled = true) {
  return useQuery({
    queryKey: personaKeys.activeSummary,
    queryFn: async (): Promise<PersonaSummary | null> => {
      const summaries = await listPersonaSummaries();
      return summaries.find((persona) => boolish(persona.isActive ?? persona.active, false)) ?? null;
    },
    enabled,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function useCreatePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => storageApi.create<Record<string, unknown>>("personas", data),
    onSuccess: () => {
      invalidatePersonaCollectionQueries(qc);
    },
  });
}

export function useUpdatePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      storageApi.update<Record<string, unknown>>("personas", id, data),
    onMutate: async ({ id, ...patch }) => {
      const detailKey = personaKeys.detail(id);
      await qc.cancelQueries({ queryKey: detailKey });
      await qc.cancelQueries({ queryKey: personaKeys.list, exact: true });

      const previousDetail = qc.getQueryData<Record<string, unknown> | null>(detailKey);
      const previousList = qc.getQueryData<Record<string, unknown>[]>(personaKeys.list);

      qc.setQueryData<Record<string, unknown> | null | undefined>(detailKey, (current) => {
        if (!current || typeof current !== "object") return current;
        return normalizePersonaAvatar({ ...current, ...patch });
      });

      qc.setQueryData<Record<string, unknown>[] | undefined>(personaKeys.list, (current) => {
        if (!Array.isArray(current)) return current;
        return current.map((row) =>
          row && typeof row === "object" && row.id === id ? normalizePersonaAvatar({ ...row, ...patch }) : row,
        );
      });

      return { previousDetail, previousList };
    },
    onError: (_error, variables, context) => {
      if (!context) return;
      if (context.previousDetail !== undefined) {
        qc.setQueryData(personaKeys.detail(variables.id), context.previousDetail);
      }
      if (context.previousList !== undefined) {
        qc.setQueryData(personaKeys.list, context.previousList);
      }
    },
    onSuccess: (updated, variables) => {
      if (updated && typeof updated === "object") {
        qc.setQueryData(personaKeys.detail(variables.id), normalizePersonaAvatar(updated));
      }
    },
    onSettled: (_data, _error, variables) => {
      void qc.invalidateQueries({ queryKey: personaKeys.detail(variables.id) });
      void qc.invalidateQueries({ queryKey: personaKeys.summaryDetail(variables.id) });
      invalidatePersonaCollectionQueries(qc);
    },
  });
}

export function useDeletePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("personas", id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: personaKeys.detail(id) });
      qc.removeQueries({ queryKey: personaKeys.summaryDetail(id) });
      qc.removeQueries({ queryKey: personaKeys.gallery(id) });
      invalidatePersonaCollectionQueries(qc);
    },
  });
}

export function useDuplicatePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageCommandsApi.duplicate("personas", id),
    onSuccess: () => {
      invalidatePersonaCollectionQueries(qc);
    },
  });
}

export function useActivatePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => personaApi.activate(id),
    onSuccess: (_data, id) => {
      invalidatePersonaCollectionQueries(qc);
      void qc.invalidateQueries({ queryKey: personaKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: personaKeys.summaryDetail(id) });
    },
  });
}

export function useUploadPersonaAvatar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, avatar, filename }: { id: string; avatar: string; filename?: string }) =>
      personaApi.uploadAvatar(id, avatar, filename),
    onSuccess: (_data, variables) => {
      invalidatePersonaCollectionQueries(qc);
      void qc.invalidateQueries({ queryKey: personaKeys.detail(variables.id) });
      void qc.invalidateQueries({ queryKey: personaKeys.summaryDetail(variables.id) });
    },
  });
}

export function usePersonaGalleryImages(personaId: string | null) {
  return useQuery({
    queryKey: personaKeys.gallery(personaId ?? ""),
    queryFn: async () =>
      Promise.all(
        (await storageApi.list<PersonaGalleryImage>("persona-gallery", { filters: { personaId } })).map(
          normalizePersonaGalleryImage,
        ),
      ),
    enabled: !!personaId,
    staleTime: PERSONA_STALE_TIME_MS,
  });
}

export function useUploadPersonaGalleryImage(personaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (files: File[]) =>
      runGalleryUploadBatch(files, (file) => galleryApi.uploadPersona<PersonaGalleryImage>(personaId, file)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: personaKeys.gallery(personaId) });
    },
  });
}

export function useDeletePersonaGalleryImage(personaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => storageApi.delete("persona-gallery", imageId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: personaKeys.gallery(personaId) });
    },
  });
}

export function useTagPersonaGalleryImage(personaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ imageId, patch }: { imageId: string; patch: CustomTagPatch }) =>
      storageApi.update("persona-gallery", imageId, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: personaKeys.gallery(personaId) });
    },
  });
}

export function usePersonaGroups(enabled = true) {
  return useQuery({
    queryKey: personaKeys.groups,
    queryFn: () => storageApi.list<unknown>("persona-groups", { orderBy: "updatedAt", descending: true }),
    enabled,
    staleTime: PERSONA_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function useCreatePersonaGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; description?: string; personaIds?: string[] }) =>
      storageApi.create("persona-groups", data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: personaKeys.groups });
    },
  });
}

export function useUpdatePersonaGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; description?: string; personaIds?: string[] }) =>
      storageApi.update("persona-groups", id, data),
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: personaKeys.groups });
      void qc.invalidateQueries({ queryKey: personaKeys.groupDetail(variables.id) });
    },
  });
}

export function useDeletePersonaGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("persona-groups", id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: personaKeys.groupDetail(id) });
      void qc.invalidateQueries({ queryKey: personaKeys.groups });
    },
  });
}
