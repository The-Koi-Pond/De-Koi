import { bytesToBase64 } from "../api/file-payload";
import { urlBinaryApi } from "../api/url-binary-api";

interface LoadUrlBlobOptions {
  errorMessage?: string;
  fallbackMimeType?: string;
}

function decodeDataUrlToBlob(dataUrl: string, fallbackMimeType: string): Blob {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) {
    throw new Error("Invalid data URL");
  }

  const header = dataUrl.slice(0, commaIndex);
  const payload = dataUrl.slice(commaIndex + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mimeType = mimeMatch?.[1]?.trim() || fallbackMimeType;

  if (/;base64$/i.test(header)) {
    const binary = atob(payload.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  return new Blob([decodeURIComponent(payload)], { type: mimeType });
}

export async function loadUrlBlob(url: string, options: LoadUrlBlobOptions = {}): Promise<Blob> {
  const fallbackMimeType = options.fallbackMimeType ?? "application/octet-stream";
  try {
    if (url.startsWith("data:")) {
      return decodeDataUrlToBlob(url, fallbackMimeType);
    }
    return await urlBinaryApi.load(url, fallbackMimeType);
  } catch (error) {
    if (options.errorMessage) {
      throw new Error(options.errorMessage, { cause: error });
    }
    throw error;
  }
}

export async function blobToDataUrl(blob: Blob, errorMessage = "Failed to read file"): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const mimeType = blob.type || "application/octet-stream";
    return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
  } catch (error) {
    throw new Error(errorMessage, { cause: error });
  }
}

export async function urlToDataUrl(url: string, errorMessage?: string): Promise<string> {
  if (url.startsWith("data:")) {
    return url;
  }
  const blob = await loadUrlBlob(url, errorMessage ? { errorMessage } : undefined);
  return blobToDataUrl(blob, errorMessage);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
  }
}
