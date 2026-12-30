import type { SpriteAssetInfo, VisualAssetGateway } from "../../engine/capabilities/visual-assets";
import { npcAvatarApi } from "./avatar-api";
import { bytesToBase64 } from "./file-payload";
import { spriteApi } from "./image-generation-api";
import { resolveAvatarFileUrl } from "./local-file-api";
import { inlineImageDataUrl } from "./managed-asset-paths";
import { backgroundsApi } from "./settings-assets-api";
import { urlBinaryApi } from "./url-binary-api";

const MAX_REFERENCE_IMAGE_BYTES = 6 * 1024 * 1024;
const RAW_BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

function decodedBase64ByteLength(base64: string): number {
  const cleaned = base64.replace(/\s+/g, "");
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function normalizedInlineDataUrl(value: string | null | undefined): string | null {
  const inline = inlineImageDataUrl(value);
  if (!inline) return null;
  const commaIndex = inline.indexOf(",");
  if (commaIndex < 0) return null;
  const base64 = inline.slice(commaIndex + 1);
  if (decodedBase64ByteLength(base64) > MAX_REFERENCE_IMAGE_BYTES) return null;
  return inline;
}

function normalizedRawBase64DataUrl(
  value: string | null | undefined,
  mimeType: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length <= 80) return null;
  if (!RAW_BASE64_PATTERN.test(trimmed)) return null;
  const cleaned = trimmed.replace(/\s+/g, "");
  if (decodedBase64ByteLength(cleaned) > MAX_REFERENCE_IMAGE_BYTES) return null;
  const resolvedMime =
    mimeType && /^image\/[a-z0-9.+-]+$/i.test(mimeType.trim()) ? mimeType.trim().toLowerCase() : "image/png";
  return `data:${resolvedMime};base64,${cleaned}`;
}

async function blobToBoundedDataUrl(blob: Blob, fallbackMimeType?: string | null): Promise<string | null> {
  if (blob.size <= 0 || blob.size > MAX_REFERENCE_IMAGE_BYTES) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_REFERENCE_IMAGE_BYTES) return null;
  const mimeType =
    blob.type && blob.type.toLowerCase().startsWith("image/")
      ? blob.type
      : fallbackMimeType && fallbackMimeType.toLowerCase().startsWith("image/")
        ? fallbackMimeType
        : "image/png";
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

async function loadUrlAsReferenceDataUrl(url: string, fallbackMimeType?: string | null): Promise<string | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const blob = trimmed.startsWith("blob:")
      ? await (async () => {
          const response = await fetch(trimmed);
          if (!response.ok) return null;
          return response.blob();
        })()
      : await urlBinaryApi.load(trimmed, fallbackMimeType || "image/png");
    if (!blob) return null;
    return await blobToBoundedDataUrl(blob, fallbackMimeType);
  } catch {
    return null;
  }
}

export const visualAssetsApi: VisualAssetGateway = {
  listSprites: (ownerId, ownerType) =>
    spriteApi.list<SpriteAssetInfo[]>(ownerId, ownerType ? { ownerType } : undefined),

  listBackgrounds: () => backgroundsApi.list<Array<Record<string, unknown>>>(),

  uploadNpcAvatar: (chatId, name, avatar) => npcAvatarApi.upload(chatId, name, avatar),

  uploadBackground: ({ filename, dataUrl }) => backgroundsApi.uploadDataUrl(dataUrl, filename),

  deleteBackground: (filename) => backgroundsApi.delete(filename),

  async resolveReferenceImage(source) {
    for (const candidate of [source.image, source.url, source.base64]) {
      const inline = normalizedInlineDataUrl(candidate);
      if (inline) return inline;
    }

    for (const candidate of [source.base64, source.image]) {
      const raw = normalizedRawBase64DataUrl(candidate, source.mimeType);
      if (raw) return raw;
    }

    const candidateUrls: string[] = [];
    if (source.avatarFilename || source.avatarFilePath) {
      const resolvedAvatar = await resolveAvatarFileUrl(source.avatarFilename, source.avatarFilePath).catch(() => null);
      if (resolvedAvatar) candidateUrls.push(resolvedAvatar);
    }
    for (const rawUrl of [source.url, source.image]) {
      const trimmed = rawUrl?.trim();
      if (trimmed && !candidateUrls.includes(trimmed)) {
        candidateUrls.push(trimmed);
      }
    }

    for (const url of candidateUrls) {
      const inline = normalizedInlineDataUrl(url);
      if (inline) return inline;
      const loaded = await loadUrlAsReferenceDataUrl(url, source.mimeType);
      if (loaded) return loaded;
    }

    return null;
  },
};
