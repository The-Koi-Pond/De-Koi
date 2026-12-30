import type { GeneratedImageResult } from "../../engine/contracts/generated-image";
import { isRecord } from "../../engine/shared/value-readers";
import {
  dataUrlToUploadPayload,
  fileToUploadPayload,
  IMAGE_UPLOAD_SIZE_ERROR,
  MAX_IMAGE_UPLOAD_BYTES,
} from "./file-payload";
import {
  invalidateRemoteManagedAssetObjectUrlsAfter,
  resolveGalleryFileUrl,
  resolveSpriteFileUrl,
} from "./local-file-api";
import { invokeTauri } from "./tauri-client";

export type SpriteOwnerType = "character" | "persona";

export interface SpriteOwnerOptions {
  ownerType?: SpriteOwnerType;
}

function ownerArgs(characterId: string, options?: SpriteOwnerOptions): Record<string, unknown> {
  return options?.ownerType ? { characterId, ownerType: options.ownerType } : { characterId };
}

async function resolveSpriteRecord(ownerType: SpriteOwnerType, ownerId: string, value: unknown): Promise<unknown> {
  if (!isRecord(value)) return value;
  const filename = typeof value.filename === "string" ? value.filename : null;
  const url = typeof value.url === "string" ? value.url : null;
  const cacheKey = typeof value.cacheKey === "string" || typeof value.cacheKey === "number" ? value.cacheKey : null;
  const resolved = await resolveSpriteFileUrl(ownerType, ownerId, filename, url, cacheKey).catch(() => null);
  return resolved ? { ...value, url: resolved } : value;
}

async function resolveSpriteCollectionResponse<T>(
  ownerType: SpriteOwnerType,
  ownerId: string,
  response: T,
): Promise<T> {
  if (Array.isArray(response)) {
    return (await Promise.all(response.map((item) => resolveSpriteRecord(ownerType, ownerId, item)))) as T;
  }
  if (isRecord(response) && Array.isArray(response.sprites)) {
    const sprites = await Promise.all(response.sprites.map((item) => resolveSpriteRecord(ownerType, ownerId, item)));
    return { ...response, sprites } as T;
  }
  return (await resolveSpriteRecord(ownerType, ownerId, response)) as T;
}

export const spriteApi = {
  capabilities: <T = Record<string, unknown>>() => invokeTauri<T>("sprite_capabilities_command"),

  cleanupStatus: <T = Record<string, unknown>>() => invokeTauri<T>("sprite_cleanup_status_command"),

  list: async <T = unknown[]>(characterId: string, options?: SpriteOwnerOptions): Promise<T> => {
    const ownerType = options?.ownerType ?? "character";
    const result = await invokeTauri<T>("sprite_list", ownerArgs(characterId, options));
    return resolveSpriteCollectionResponse(ownerType, characterId, result);
  },

  upload: async <T = Record<string, unknown>>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ): Promise<T> => {
    const ownerType = options?.ownerType ?? "character";
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_upload", { ...ownerArgs(characterId, options), body }),
      "sprite",
    );
    return resolveSpriteCollectionResponse(ownerType, characterId, result);
  },

  bulkUpload: async <T = Record<string, unknown>>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ): Promise<T> => {
    const ownerType = options?.ownerType ?? "character";
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_upload_bulk", { ...ownerArgs(characterId, options), body }),
      "sprite",
    );
    return resolveSpriteCollectionResponse(ownerType, characterId, result);
  },

  delete: <T = Record<string, unknown>>(characterId: string, expression: string, options?: SpriteOwnerOptions) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_delete", { ...ownerArgs(characterId, options), expression }),
      "sprite",
    ),

  exportArchive: <T = Record<string, unknown>>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ) => invokeTauri<T>("sprite_export", { ...ownerArgs(characterId, options), body }),

  generateSheetPreview: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_generate_sheet_preview", { body }),

  generateSheet: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_generate_sheet", { body }, { timeoutMs: null }),

  cleanup: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_cleanup", { body }, { timeoutMs: null }),

  cleanupSaved: async <T = Record<string, unknown>>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ): Promise<T> => {
    const ownerType = options?.ownerType ?? "character";
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_cleanup_saved", { ...ownerArgs(characterId, options), body }, { timeoutMs: null }),
      "sprite",
    );
    return resolveSpriteCollectionResponse(ownerType, characterId, result);
  },

  cleanupRestore: async <T = Record<string, unknown>>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ): Promise<T> => {
    const ownerType = options?.ownerType ?? "character";
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_cleanup_restore", { ...ownerArgs(characterId, options), body }),
      "sprite",
    );
    return resolveSpriteCollectionResponse(ownerType, characterId, result);
  },
};

export const imageGenerationApi = {
  avatarPreview: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("avatar_generation_preview_command", { body }),

  avatarGenerate: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("avatar_generation_command", { body }, { timeoutMs: null }),

  generate: <T = GeneratedImageResult>(body: Record<string, unknown>) =>
    invokeTauri<T>("image_generate", { body }, { timeoutMs: null }),
};

export const galleryApi = {
  uploadCharacter: async <T = Record<string, unknown>>(characterId: string, file: File): Promise<T> => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_gallery_upload", { characterId, body: { file: payload } }),
      "gallery",
    );
  },

  uploadCharacterDataUrl: async <T = Record<string, unknown>>(
    characterId: string,
    dataUrl: string,
    options?: { filename?: string },
  ): Promise<T> => {
    const payload = dataUrlToUploadPayload(dataUrl, options?.filename ?? "image.png", {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    const uploaded = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_gallery_upload", { characterId, body: { file: payload } }),
      "gallery",
    );
    if (isRecord(uploaded)) {
      const filename = typeof uploaded.filename === "string" ? uploaded.filename : null;
      const filePath = typeof uploaded.filePath === "string" ? uploaded.filePath : null;
      const resolvedUrl = await resolveGalleryFileUrl(filename, filePath).catch(() => null);
      if (resolvedUrl) {
        return { ...uploaded, url: resolvedUrl } as T;
      }
    }
    return uploaded;
  },

  uploadPersona: async <T = Record<string, unknown>>(personaId: string, file: File): Promise<T> => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("persona_gallery_upload", { personaId, body: { file: payload } }),
      "gallery",
    );
  },

  uploadChat: async <T = Record<string, unknown>>(chatId: string, file: File): Promise<T> => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("chat_gallery_upload", { chatId, body: { file: payload } }),
      "gallery",
    );
  },

  uploadGlobal: async <T = Record<string, unknown>>(file: File, folderId?: string | null): Promise<T> => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("global_gallery_upload", {
        folderId: folderId ?? null,
        body: { file: payload },
      }),
      "gallery",
    );
  },
};
