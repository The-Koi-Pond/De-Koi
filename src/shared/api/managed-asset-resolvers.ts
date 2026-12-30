import {
  LOREBOOK_IMAGE_URL_PREFIX,
  USER_BACKGROUND_URL_PREFIX,
  appendCacheBust,
  avatarRemoteManagedPath,
  cacheBustQuery,
  decodeLocalAssetPath,
  filePathToAssetUrl,
  filenameFromPath,
  inlineImageDataUrl,
  isAbsoluteFilesystemPath,
  userBackgroundUrl,
} from "./managed-asset-paths";
import { resolveManagedAssetThumbnailFileUrl } from "./managed-asset-thumbnails";
import {
  remoteManagedAssetRequiresAuthorizedFetch,
  remoteManagedAssetResolvableUrl,
  remoteManagedAssetUrl,
} from "./remote-managed-assets";
import { remoteRuntimeTarget } from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

type PathResponse = { path?: string | null };

export { resolveManagedAssetThumbnailFileUrl } from "./managed-asset-thumbnails";

export function backgroundFileUrlFromPath(
  filename: string | null | undefined,
  absolutePath?: string | null,
): string | null {
  const safeFilename = filename?.trim() || null;
  if (remoteManagedAssetRequiresAuthorizedFetch("background", safeFilename)) {
    return safeFilename ? userBackgroundUrl(safeFilename) : null;
  }
  const remoteUrl = remoteManagedAssetUrl("background", safeFilename);
  if (remoteUrl) return remoteUrl;
  if (remoteRuntimeTarget()) {
    return safeFilename ? userBackgroundUrl(safeFilename) : null;
  }
  if (absolutePath) return filePathToAssetUrl(absolutePath);
  if (safeFilename) return userBackgroundUrl(safeFilename);
  return null;
}

export function avatarFileUrlFromPath(
  filename: string | null | undefined,
  absolutePath?: string | null,
  cacheKey?: string | number | null,
): string | null {
  const remotePath = avatarRemoteManagedPath(filename, absolutePath);
  if (remoteManagedAssetRequiresAuthorizedFetch("avatar", remotePath)) {
    return null;
  }
  const remoteUrl = remoteManagedAssetUrl("avatar", remotePath, cacheBustQuery(cacheKey));
  if (remoteUrl) return remoteUrl;
  if (remoteRuntimeTarget()) return null;
  if (absolutePath) return appendCacheBust(filePathToAssetUrl(absolutePath), cacheKey);
  return null;
}

export async function resolveFontFileUrl(
  filename: string | null | undefined,
  absolutePath?: string | null,
): Promise<string | null> {
  const resolvedFilename = filename?.trim() || filenameFromPath(absolutePath);
  const remoteUrl = await remoteManagedAssetResolvableUrl("font", resolvedFilename);
  if (remoteUrl) return remoteUrl;
  if (remoteRuntimeTarget()) return null;
  if (absolutePath) return filePathToAssetUrl(absolutePath);
  return null;
}

export async function resolveAvatarFileUrl(
  filename: string | null | undefined,
  absolutePath?: string | null,
  cacheKey?: string | number | null,
): Promise<string | null> {
  const remotePath = avatarRemoteManagedPath(filename, absolutePath);
  const remoteUrl = await remoteManagedAssetResolvableUrl("avatar", remotePath, cacheBustQuery(cacheKey));
  if (remoteUrl) return remoteUrl;
  if (remoteRuntimeTarget()) return null;
  if (absolutePath) return appendCacheBust(filePathToAssetUrl(absolutePath), cacheKey);
  return null;
}

export function galleryThumbnailPath(filename: string | null | undefined, absolutePath?: string | null): string | null {
  return filenameFromPath(filename) ?? filenameFromPath(absolutePath);
}

export async function resolveGalleryFileUrl(
  filename: string | null | undefined,
  absolutePath?: string | null,
): Promise<string | null> {
  const resolvedFilename = filenameFromPath(filename) ?? filenameFromPath(absolutePath);
  const remoteUrl = await remoteManagedAssetResolvableUrl("gallery", resolvedFilename);
  if (remoteUrl) return remoteUrl;
  if (remoteRuntimeTarget()) return null;
  if (!resolvedFilename) return null;
  const response = await invokeTauri<PathResponse>("gallery_file_path", { filename: resolvedFilename });
  return response?.path ? filePathToAssetUrl(response.path) : null;
}

export async function resolveVoiceNoteFileUrl(
  chatId: string,
  filename: string | null | undefined,
  fallbackUrl?: string | null,
): Promise<string | null> {
  const trimmedChatId = chatId.trim();
  const safeFilename = filenameFromPath(filename);
  if (trimmedChatId && safeFilename) {
    const remoteUrl = await remoteManagedAssetResolvableUrl("voice-note", `${trimmedChatId}/${safeFilename}`);
    if (remoteUrl) return remoteUrl;
  }
  if (remoteRuntimeTarget()) {
    if (!fallbackUrl?.trim() || isAbsoluteFilesystemPath(fallbackUrl)) return null;
    return fallbackUrl;
  }
  if (fallbackUrl?.trim()) return filePathToAssetUrl(fallbackUrl);
  return null;
}

export async function resolveSpriteFileUrl(
  ownerType: "character" | "persona",
  ownerId: string,
  filename: string | null | undefined,
  fallbackUrl?: string | null,
  cacheKey?: string | number | null,
): Promise<string | null> {
  const trimmedOwnerId = ownerId.trim();
  const safeFilename = filenameFromPath(filename) ?? filenameFromPath(fallbackUrl);
  if (trimmedOwnerId && safeFilename) {
    const remoteUrl = await remoteManagedAssetResolvableUrl(
      "sprite",
      `${ownerType}/${trimmedOwnerId}/${safeFilename}`,
      cacheBustQuery(cacheKey),
    );
    if (remoteUrl) return remoteUrl;
  }
  if (remoteRuntimeTarget()) {
    if (!fallbackUrl?.trim() || isAbsoluteFilesystemPath(fallbackUrl)) return null;
    return appendCacheBust(fallbackUrl, cacheKey);
  }
  if (fallbackUrl?.trim()) return appendCacheBust(filePathToAssetUrl(fallbackUrl), cacheKey);
  return null;
}

export async function resolveManagedLocalAssetUrl(value: string | null | undefined): Promise<string | null> {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(USER_BACKGROUND_URL_PREFIX)) {
    const filename = decodeLocalAssetPath(trimmed.slice(USER_BACKGROUND_URL_PREFIX.length));
    const remoteUrl = await remoteManagedAssetResolvableUrl("background", filename);
    if (remoteUrl) return remoteUrl;
    if (remoteRuntimeTarget()) return null;
    const response = await invokeTauri<PathResponse>("background_file_path", { filename });
    return response?.path ? filePathToAssetUrl(response.path) : null;
  }

  if (trimmed.startsWith(LOREBOOK_IMAGE_URL_PREFIX)) {
    const filename = decodeLocalAssetPath(trimmed.slice(LOREBOOK_IMAGE_URL_PREFIX.length));
    const remoteUrl = await remoteManagedAssetResolvableUrl("lorebook", filename);
    if (remoteUrl) return remoteUrl;
    if (remoteRuntimeTarget()) return null;
    const response = await invokeTauri<PathResponse>("lorebook_image_file_path", { filename });
    return response?.path ? filePathToAssetUrl(response.path) : null;
  }

  if (remoteRuntimeTarget() && isAbsoluteFilesystemPath(trimmed)) {
    return null;
  }
  return filePathToAssetUrl(trimmed);
}

export async function resolveManagedLocalAssetThumbnailUrl(
  value: string | null | undefined,
  size = 256,
): Promise<string | null> {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(USER_BACKGROUND_URL_PREFIX)) {
    const filename = decodeLocalAssetPath(trimmed.slice(USER_BACKGROUND_URL_PREFIX.length));
    const thumbnail = await resolveManagedAssetThumbnailFileUrl("background", filename, size).catch(() => null);
    return thumbnail ?? resolveManagedLocalAssetUrl(trimmed);
  }

  if (trimmed.startsWith(LOREBOOK_IMAGE_URL_PREFIX)) {
    const filename = decodeLocalAssetPath(trimmed.slice(LOREBOOK_IMAGE_URL_PREFIX.length));
    const thumbnail = await resolveManagedAssetThumbnailFileUrl("lorebook", filename, size).catch(() => null);
    return thumbnail ?? resolveManagedLocalAssetUrl(trimmed);
  }

  return resolveManagedLocalAssetUrl(trimmed);
}

export async function resolveEntityImageUrl(
  collection: string,
  imagePath?: string | null,
  imageFilename?: string | null,
): Promise<string | null> {
  const inline = inlineImageDataUrl(imagePath);
  if (inline) return inline;

  const filename = filenameFromPath(imageFilename) ?? filenameFromPath(imagePath);
  if (filename) {
    const remoteUrl = await remoteManagedAssetResolvableUrl("entity-image", `${collection}/${filename}`);
    if (remoteUrl) return remoteUrl;
  }
  if (remoteRuntimeTarget()) {
    if (!imagePath?.trim() || isAbsoluteFilesystemPath(imagePath)) return null;
    return imagePath;
  }
  if (imagePath?.trim()) return filePathToAssetUrl(imagePath);
  return null;
}
