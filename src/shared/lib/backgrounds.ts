import { USER_BACKGROUND_URL_PREFIX, decodeLocalAssetPath, userBackgroundUrl } from "../api/local-file-api";

const DIRECT_URL_PREFIX_RE = /^(?:https?:|data:|blob:)/i;

export function chatBackgroundMetadataToUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(USER_BACKGROUND_URL_PREFIX)) return trimmed;
  if (DIRECT_URL_PREFIX_RE.test(trimmed) || trimmed.startsWith("/")) return trimmed;
  return userBackgroundUrl(trimmed);
}

export function chatBackgroundUrlToMetadata(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(USER_BACKGROUND_URL_PREFIX)) {
    const decoded = decodeLocalAssetPath(trimmed.slice(USER_BACKGROUND_URL_PREFIX.length)).trim();
    return decoded || null;
  }
  return trimmed;
}
