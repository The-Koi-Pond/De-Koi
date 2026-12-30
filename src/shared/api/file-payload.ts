import { MAX_FILE_SIZES } from "../../engine/contracts/constants/defaults";

export interface UploadFilePayload {
  name: string;
  type: string;
  size: number;
  lastModified?: number;
  base64: string;
}

export interface FilePayloadOptions {
  maxBytes?: number;
  tooLargeMessage?: string;
}

export const MAX_IMAGE_UPLOAD_BYTES = MAX_FILE_SIZES.IMAGE_UPLOAD;
export const IMAGE_UPLOAD_SIZE_ERROR = "Image file exceeds the 20 MB upload limit.";
export const MAX_CHARACTER_IMPORT_UPLOAD_BYTES = MAX_FILE_SIZES.CHARACTER_IMPORT;
export const CHARACTER_IMPORT_SIZE_ERROR = "Character import file exceeds the 75 MB upload limit.";
export const CHAT_IMPORT_SIZE_ERROR = "Chat import file exceeds the 50 MB upload limit.";
export const FONT_UPLOAD_SIZE_ERROR = "Font file exceeds the 10 MB upload limit.";
export const MAX_KNOWLEDGE_SOURCE_UPLOAD_BYTES = MAX_FILE_SIZES.KNOWLEDGE_SOURCE;
export const KNOWLEDGE_SOURCE_UPLOAD_SIZE_ERROR = "Knowledge source file exceeds the 50 MB upload limit.";

// Multiple of 3 so intermediate base64 chunks never emit padding characters, while staying under 32,768 bytes.
const BASE64_CHUNK_BYTES = 24_576;

function sizeLimitError(options?: FilePayloadOptions): Error {
  return new Error(options?.tooLargeMessage ?? "File exceeds the maximum upload size.");
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    const chunk = bytes.subarray(offset, Math.min(offset + BASE64_CHUNK_BYTES, bytes.length));
    let binary = "";
    for (let index = 0; index < chunk.length; index += 1) {
      binary += String.fromCharCode(chunk[index]!);
    }
    encoded += btoa(binary);
  }
  return encoded;
}

export async function fileToUploadPayload(file: File, options?: FilePayloadOptions): Promise<UploadFilePayload> {
  if (options?.maxBytes !== undefined && file.size > options.maxBytes) {
    throw sizeLimitError(options);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (options?.maxBytes !== undefined && bytes.byteLength > options.maxBytes) {
    throw sizeLimitError(options);
  }
  return {
    name: file.name,
    type: file.type,
    size: typeof file.size === "number" ? file.size : bytes.byteLength,
    ...(typeof file.lastModified === "number" ? { lastModified: file.lastModified } : {}),
    base64: bytesToBase64(bytes),
  };
}

export function dataUrlToUploadPayload(
  dataUrl: string,
  filename: string,
  options?: FilePayloadOptions,
): UploadFilePayload {
  const match = dataUrl.trim().match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (!match) {
    throw new Error("Generated banner must be an image.");
  }
  const mimeType = match[1]!.toLowerCase();
  const base64 = match[2]!.replace(/\s+/g, "");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const size = Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
  if (options?.maxBytes !== undefined && size > options.maxBytes) {
    throw sizeLimitError(options);
  }
  return {
    name: filename,
    type: mimeType,
    size,
    base64,
  };
}

export async function formDataToJson(
  formData: FormData,
  options?: FilePayloadOptions,
): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    const encoded =
      typeof File !== "undefined" && value instanceof File ? await fileToUploadPayload(value, options) : value;
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      const existing = result[key];
      result[key] = Array.isArray(existing) ? [...existing, encoded] : [existing, encoded];
    } else {
      result[key] = encoded;
    }
  }
  return result;
}
