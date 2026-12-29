import type { GeneratedImageResult } from "../../engine/contracts/generated-image";
import { invokeTauri } from "./tauri-client";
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
import { isRecord } from "../../engine/shared/value-readers";

export type SpriteOwnerType = "character" | "persona";

export interface SpriteOwnerOptions {
  ownerType?: SpriteOwnerType;
}

function spriteOwnerArgs(characterId: string, options?: SpriteOwnerOptions) {
  return {
    characterId,
    ownerType: options?.ownerType ?? "character",
  };
}

type SpriteRecord = {
  absolutePath?: unknown;
  cacheKey?: unknown;
  expression?: unknown;
  filename?: unknown;
  ownerId?: unknown;
  ownerType?: unknown;
  url?: unknown;
};

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readCacheKey(value: unknown): string | number | null {
  return typeof value === "string" || typeof value === "number" ? value : null;
}

function isSpriteRecord(value: unknown): value is SpriteRecord {
  return isRecord(value) && typeof value.filename === "string" && typeof value.expression === "string";
}

async function resolveSpriteRecordUrl(
  sprite: SpriteRecord,
  ownerId: string,
  ownerType: SpriteOwnerType,
): Promise<SpriteRecord> {
  const filename = readString(sprite.filename);
  if (!filename) return sprite;
  const resolvedUrl = await resolveSpriteFileUrl(
    readString(sprite.ownerType) ?? ownerType,
    readString(sprite.ownerId) ?? ownerId,
    filename,
    readString(sprite.absolutePath),
    readCacheKey(sprite.cacheKey),
  );
  return resolvedUrl ? { ...sprite, url: resolvedUrl } : sprite;
}

async function resolveSpriteResponse<T>(value: T, ownerId: string, ownerType: SpriteOwnerType): Promise<T> {
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) => (isSpriteRecord(item) ? resolveSpriteRecordUrl(item, ownerId, ownerType) : item)),
    ) as T;
  }
  if (isRecord(value) && Array.isArray(value.sprites)) {
    return {
      ...value,
      sprites: await Promise.all(
        value.sprites.map((item) => (isSpriteRecord(item) ? resolveSpriteRecordUrl(item, ownerId, ownerType) : item)),
      ),
    } as T;
  }
  if (isSpriteRecord(value)) {
    return (await resolveSpriteRecordUrl(value, ownerId, ownerType)) as T;
  }
  return value;
}

export const spriteApi = {
  capabilities: <T = unknown>() => invokeTauri<T>("sprite_capabilities_command"),
  cleanupStatus: <T = unknown>() => invokeTauri<T>("sprite_cleanup_status_command"),
  generateSheetPreview: <T = unknown>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_generate_sheet_preview", { body }),
  // Sheet generation and background cleanup take 30-60 s or more, so the server's own limits bound them (as for
  // image_generate) instead of the 30 s hosted request limit, which dropped the paid result while the server kept going.
  generateSheet: <T = unknown>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_generate_sheet", { body }, { timeoutMs: null }),
  cleanup: <T = unknown>(body: Record<string, unknown>) =>
    invokeTauri<T>("sprite_cleanup", { body }, { timeoutMs: null }),
  list: async <T = unknown>(characterId: string, options?: SpriteOwnerOptions) => {
    const owner = spriteOwnerArgs(characterId, options);
    return resolveSpriteResponse(await invokeTauri<T>("sprite_list", owner), owner.characterId, owner.ownerType);
  },
  exportArchive: <T = unknown>(characterId: string, body: Record<string, unknown>, options?: SpriteOwnerOptions) =>
    invokeTauri<T>("sprite_export", { ...spriteOwnerArgs(characterId, options), body }),
  upload: async <T = unknown>(characterId: string, body: Record<string, unknown>, options?: SpriteOwnerOptions) => {
    const owner = spriteOwnerArgs(characterId, options);
    return resolveSpriteResponse(
      await invalidateRemoteManagedAssetObjectUrlsAfter(invokeTauri<T>("sprite_upload", { ...owner, body }), "sprite"),
      owner.characterId,
      owner.ownerType,
    );
  },
  bulkUpload: async <T = unknown>(characterId: string, body: Record<string, unknown>, options?: SpriteOwnerOptions) => {
    const owner = spriteOwnerArgs(characterId, options);
    return resolveSpriteResponse(
      await invalidateRemoteManagedAssetObjectUrlsAfter(
        invokeTauri<T>("sprite_upload_bulk", { ...owner, body }),
        "sprite",
      ),
      owner.characterId,
      owner.ownerType,
    );
  },
  delete: <T = unknown>(characterId: string, expression: string, options?: SpriteOwnerOptions) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("sprite_delete", { ...spriteOwnerArgs(characterId, options), expression }),
      "sprite",
    ),
  cleanupSaved: async <T = unknown>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ) => {
    const owner = spriteOwnerArgs(characterId, options);
    return resolveSpriteResponse(
      await invalidateRemoteManagedAssetObjectUrlsAfter(
        invokeTauri<T>("sprite_cleanup_saved", { ...owner, body }, { timeoutMs: null }),
        "sprite",
      ),
      owner.characterId,
      owner.ownerType,
    );
  },
  cleanupRestore: async <T = unknown>(
    characterId: string,
    body: Record<string, unknown>,
    options?: SpriteOwnerOptions,
  ) => {
    const owner = spriteOwnerArgs(characterId, options);
    return resolveSpriteResponse(
      await invalidateRemoteManagedAssetObjectUrlsAfter(
        invokeTauri<T>("sprite_cleanup_restore", { ...owner, body }),
        "sprite",
      ),
      owner.characterId,
      owner.ownerType,
    );
  },
};

export const imageGenerationApi = {
  avatarPreview: <T = unknown>(body: Record<string, unknown>) =>
    invokeTauri<T>("avatar_generation_preview_command", { body }),
  avatarGenerate: <T = unknown>(body: Record<string, unknown>) =>
    invokeTauri<T>("avatar_generation_command", { body }, { timeoutMs: null }),
  generate: (body: Record<string, unknown>) =>
    invokeTauri<GeneratedImageResult>("image_generate", { body }, { timeoutMs: null }),
};

type CharacterGalleryUploadRecord = {
  filePath?: unknown;
  filename?: unknown;
  url?: unknown;
};

function readOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function resolveCharacterGalleryUploadRecord<T>(value: T): Promise<T> {
  if (!isRecord(value)) return value;
  const record = value as CharacterGalleryUploadRecord;
  const resolvedUrl = await resolveGalleryFileUrl(
    readOptionalString(record.filename),
    readOptionalString(record.filePath),
  ).catch(() => null);
  return (resolvedUrl ? { ...value, url: resolvedUrl } : value) as T;
}
export const galleryApi = {
  uploadCharacter: async <T = unknown>(characterId: string, file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_gallery_upload", { characterId, body: { file: payload } }),
      "gallery",
    );
    return resolveCharacterGalleryUploadRecord(result);
  },
  uploadCharacterDataUrl: async <T = unknown>(
    characterId: string,
    dataUrl: string,
    options: { filename?: string } = {},
  ) => {
    const payload = dataUrlToUploadPayload(dataUrl, options.filename ?? "public-profile-banner.png", {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    const result = await invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_gallery_upload", { characterId, body: { file: payload } }),
      "gallery",
    );
    return resolveCharacterGalleryUploadRecord(result);
  },
  uploadPersona: async <T = unknown>(personaId: string, file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("persona_gallery_upload", { personaId, body: { file: payload } }),
      "gallery",
    );
  },
  uploadChat: async <T = unknown>(chatId: string, file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("chat_gallery_upload", { chatId, body: { file: payload } }),
      "gallery",
    );
  },
  uploadGlobal: async <T = unknown>(file: File, folderId?: string | null) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("global_gallery_upload", { folderId: folderId ?? null, body: { file: payload } }),
      "gallery",
    );
  },
};
