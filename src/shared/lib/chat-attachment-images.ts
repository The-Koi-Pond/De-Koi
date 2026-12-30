import { blobToDataUrl } from "./url-blob";

export interface PreparedImageAttachment {
  type: string;
  data: string;
  name: string;
  resized: boolean;
}

const MAX_PASSTHROUGH_BYTES = Math.round(1.5 * 1024 * 1024);
const MAX_PASSTHROUGH_EDGE = 1536;
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;

const COMPRESSION_ATTEMPTS = [
  { edge: 1536, quality: 0.82 },
  { edge: 1280, quality: 0.76 },
  { edge: 1024, quality: 0.68 },
] as const;

function replaceWithJpgExtension(displayName: string): string {
  const trimmed = displayName.trim() || "image";
  if (/\.[a-z0-9]+$/i.test(trimmed)) {
    return trimmed.replace(/\.[a-z0-9]+$/i, ".jpg");
  }
  return `${trimmed}.jpg`;
}

async function encodeBitmapAsJpeg(bitmap: ImageBitmap, maxEdge: number, quality: number): Promise<Blob> {
  const longestEdge = Math.max(bitmap.width, bitmap.height, 1);
  const scale = Math.min(1, maxEdge / longestEdge);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error("Failed to encode image attachment"));
          }
        },
        "image/jpeg",
        quality,
      );
    });
  }

  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("OffscreenCanvas 2D context is unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }

  throw new Error("Canvas API is unavailable");
}

export async function prepareImageAttachment(blob: Blob, displayName = "image"): Promise<PreparedImageAttachment> {
  const mimeType = blob.type || "image/png";
  const bitmap = await createImageBitmap(blob);

  try {
    const needsCompression =
      mimeType.toLowerCase() === "image/gif" ||
      blob.size > MAX_PASSTHROUGH_BYTES ||
      bitmap.width > MAX_PASSTHROUGH_EDGE ||
      bitmap.height > MAX_PASSTHROUGH_EDGE;

    if (!needsCompression) {
      const data = await blobToDataUrl(blob);
      return {
        type: mimeType,
        data,
        name: displayName,
        resized: false,
      };
    }

    for (const attempt of COMPRESSION_ATTEMPTS) {
      const compressed = await encodeBitmapAsJpeg(bitmap, attempt.edge, attempt.quality);
      if (compressed.size <= MAX_COMPRESSED_BYTES) {
        const data = await blobToDataUrl(compressed);
        return {
          type: "image/jpeg",
          data,
          name: replaceWithJpgExtension(displayName),
          resized: true,
        };
      }
    }

    throw new Error("Image attachment remains too large after compression");
  } finally {
    bitmap.close();
  }
}
