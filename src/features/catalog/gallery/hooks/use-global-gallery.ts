import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { galleryApi } from "../../../../shared/api/image-generation-api";
import { galleryThumbnailPath, resolveManagedAssetThumbnailFileUrl } from "../../../../shared/api/local-file-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import type { CustomKind, CustomTagPatch } from "../../../../shared/lib/custom-emoji";
import { runGalleryUploadBatch } from "../../../../shared/lib/gallery-upload";
import { globalGalleryKeys } from "../query-keys";

export interface GlobalGalleryImage {
  id: string;
  folderId: string | null;
  filePath: string;
  filename: string | null;
  prompt?: string | null;
  provider?: string | null;
  model?: string | null;
  width?: number | null;
  height?: number | null;
  customKind?: CustomKind | null;
  customName?: string | null;
  createdAt: string;
  url: string;
}

export interface GalleryFolder {
  id: string;
  name: string;
  createdAt: string;
}

export const GLOBAL_GALLERY_PAGE_SIZE = 48;

interface GlobalGalleryPage {
  images: GlobalGalleryImage[];
  nextCursor: string | undefined;
}

function normalizeFolderId(folderId: unknown): string | null {
  return typeof folderId === "string" && folderId.trim().length > 0 ? folderId.trim() : null;
}

async function normalizeGlobalGalleryImage(row: GlobalGalleryImage): Promise<GlobalGalleryImage> {
  const existingUrl = typeof row.url === "string" ? row.url.trim() : "";
  let url = existingUrl;
  if (!url) {
    const thumb = await resolveManagedAssetThumbnailFileUrl(
      "gallery",
      galleryThumbnailPath(row.filename, row.filePath),
      256,
    ).catch(() => null);
    url = thumb || row.filePath || "";
  }
  return {
    ...row,
    folderId: normalizeFolderId(row.folderId),
    url,
  };
}

export async function fetchGlobalGalleryPage(before?: string): Promise<GlobalGalleryPage> {
  const rows = await storageApi.list<GlobalGalleryImage>("global-gallery", {
    orderBy: "createdAt",
    descending: true,
    limit: GLOBAL_GALLERY_PAGE_SIZE,
    ...(before ? { before } : {}),
  });

  const images = await Promise.all(rows.map(normalizeGlobalGalleryImage));
  const last = rows.length >= GLOBAL_GALLERY_PAGE_SIZE ? rows[rows.length - 1] : undefined;
  const nextCursor = last ? `${last.createdAt}|${last.id}` : undefined;

  return { images, nextCursor };
}

export function useGlobalGalleryImages() {
  return useInfiniteQuery({
    queryKey: globalGalleryKeys.images,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchGlobalGalleryPage(pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    select: (data) => data.pages.flatMap((page) => page.images),
    staleTime: 5 * 60_000,
  });
}

export function useUploadGlobalGalleryImages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ files, folderId = null }: { files: File[]; folderId?: string | null }) =>
      runGalleryUploadBatch(files, (file) => galleryApi.uploadGlobal<GlobalGalleryImage>(file, folderId)),
    onSettled: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.images }),
  });
}

export function useDeleteGlobalGalleryImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => storageApi.delete("global-gallery", imageId),
    onSuccess: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.images }),
  });
}

export function useMoveGlobalGalleryImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ imageId, folderId }: { imageId: string; folderId: string | null }) =>
      storageApi.update<GlobalGalleryImage>("global-gallery", imageId, { folderId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.images }),
  });
}

export function useTagGlobalGalleryImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ imageId, patch }: { imageId: string; patch: CustomTagPatch }) =>
      storageApi.update<GlobalGalleryImage>("global-gallery", imageId, { ...patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.images }),
  });
}

export function useGalleryFolders() {
  return useQuery({
    queryKey: globalGalleryKeys.folders,
    queryFn: async () => {
      const folders = await storageApi.list<GalleryFolder>("gallery-folders");
      return [...folders].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
    },
    staleTime: 5 * 60_000,
  });
}

export function useCreateGalleryFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => storageApi.create<GalleryFolder>("gallery-folders", { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.folders }),
  });
}

export function useRenameGalleryFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ folderId, name }: { folderId: string; name: string }) =>
      storageApi.update<GalleryFolder>("gallery-folders", folderId, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: globalGalleryKeys.folders }),
  });
}

export function useDeleteGalleryFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (folderId: string) => storageApi.delete("gallery-folders", folderId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: globalGalleryKeys.folders });
      void qc.invalidateQueries({ queryKey: globalGalleryKeys.images });
    },
  });
}
