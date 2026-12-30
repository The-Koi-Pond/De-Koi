import { useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeGeneratedImageResult } from "../../../../engine/contracts/generated-image";
import type { Chat } from "../../../../engine/contracts/types/chat";
import { parseRecord, readString } from "../../../../engine/generation/runtime-records";
import { galleryApi, imageGenerationApi } from "../../../../shared/api/image-generation-api";
import { resolveGalleryFileUrl } from "../../../../shared/api/local-file-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { runGalleryUploadBatch } from "../../../../shared/lib/gallery-upload";
import type { ChatImage } from "../../../../shared/types/gallery";
import { galleryKeys } from "../query-keys";

function resolveChatImageConnectionId(chat: Chat | null | undefined): string {
  const metadata = parseRecord(chat?.metadata);
  const direct = readString(metadata.imageGenConnectionId).trim();
  if (direct) return direct;
  return readString(metadata.illustrationImageConnectionId).trim();
}

export function useGalleryImages(chat: Chat | null | undefined) {
  const chatId = chat?.id ?? "";
  return useQuery({
    queryKey: galleryKeys.images(chatId),
    enabled: Boolean(chatId),
    retry: false,
    queryFn: async () => {
      const rows = await storageApi.list<ChatImage>("gallery", {
        filters: { chatId },
      });
      const resolved = await Promise.all(
        rows.map(async (item) => {
          const url = await resolveGalleryFileUrl(item.filename, item.filePath).catch(() => null);
          return {
            ...item,
            url: url || item.url || item.filePath || "",
          };
        }),
      );
      return resolved.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    },
  });
}

export function useUploadGalleryImage(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (files: File[]) =>
      runGalleryUploadBatch(files, (file) => galleryApi.uploadChat<ChatImage>(chatId, file)),
    onSettled: () => qc.invalidateQueries({ queryKey: galleryKeys.images(chatId) }),
  });
}

export function useRegenerateGalleryImage(chat: Chat | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (image: ChatImage) => {
      if (!chat?.id) {
        throw new Error("Open a chat before regenerating an image.");
      }
      const prompt = typeof image.prompt === "string" ? image.prompt.trim() : "";
      if (!prompt) {
        throw new Error("This image does not have a saved prompt to regenerate from.");
      }
      const connectionId = resolveChatImageConnectionId(chat);
      if (!connectionId) {
        throw new Error("Configure an image generation connection for this chat first.");
      }

      const generated = await imageGenerationApi.generate({
        connectionId,
        prompt,
        ...(typeof image.width === "number" && image.width > 0 ? { width: image.width } : {}),
        ...(typeof image.height === "number" && image.height > 0 ? { height: image.height } : {}),
      });

      const normalized = normalizeGeneratedImageResult(generated);
      if (!normalized.dataUrl) {
        throw new Error("Image generation did not return an image.");
      }

      return storageApi.create<ChatImage>("gallery", {
        chatId: chat.id,
        image: normalized.dataUrl,
        prompt,
        provider: generated.provider,
        model: generated.model,
        mimeType: normalized.mimeType,
        ext: normalized.ext,
        ...(typeof image.width === "number" && image.width > 0 ? { width: image.width } : {}),
        ...(typeof image.height === "number" && image.height > 0 ? { height: image.height } : {}),
      });
    },
    onSuccess: () => {
      if (chat?.id) {
        return qc.invalidateQueries({ queryKey: galleryKeys.images(chat.id) });
      }
    },
  });
}

export function useDeleteGalleryImage(chatId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => storageApi.delete("gallery", imageId),
    onSuccess: () => qc.invalidateQueries({ queryKey: galleryKeys.images(chatId) }),
  });
}
