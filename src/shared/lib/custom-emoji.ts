export type CustomKind = "emoji" | "sticker";

export type CustomTagPatch = {
  customKind: CustomKind | null;
  customName: string | null;
  width?: number;
  height?: number;
};

export type CustomKindValidation = { ok: true } | { ok: false; reason: string };

const MAX_CUSTOM_NAME_LENGTH = 32;
const MAX_EMOJI_DIMENSION = 256;
const MAX_STICKER_DIMENSION = 512;

export function slugifyCustomName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_CUSTOM_NAME_LENGTH)
    .replace(/_+$/g, "");
}

export function validateDimensionsForKind(width: number, height: number, kind: CustomKind): CustomKindValidation {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { ok: false, reason: "Could not read valid image dimensions." };
  }

  if (kind === "emoji") {
    if (width <= MAX_EMOJI_DIMENSION && height <= MAX_EMOJI_DIMENSION) {
      return { ok: true };
    }
    if (width <= MAX_STICKER_DIMENSION && height <= MAX_STICKER_DIMENSION) {
      return {
        ok: false,
        reason: `Emojis must be ${MAX_EMOJI_DIMENSION}×${MAX_EMOJI_DIMENSION} px or smaller (this image is ${width}×${height} px). Tag it as a sticker instead.`,
      };
    }
    return {
      ok: false,
      reason: `Emojis must be ${MAX_EMOJI_DIMENSION}×${MAX_EMOJI_DIMENSION} px or smaller (this image is ${width}×${height} px).`,
    };
  }

  if (width <= MAX_STICKER_DIMENSION && height <= MAX_STICKER_DIMENSION) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `Stickers must be ${MAX_STICKER_DIMENSION}×${MAX_STICKER_DIMENSION} px or smaller (this image is ${width}×${height} px).`,
  };
}

export function readImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      } else {
        reject(new Error("Could not read valid image dimensions."));
      }
    };
    image.onerror = () => {
      reject(new Error("Could not load this image to measure it."));
    };
    image.src = url;
  });
}
