import { triggerDownload, type DownloadPayload } from "./download-payload";
import { bytesToBase64 } from "./file-payload";
import { hasEmbeddedTauriIpc, invokeTauri } from "./tauri-client";

export type SaveFileResult = "saved" | "downloaded" | "cancelled";
export type SaveTextFileResult = SaveFileResult;

interface SaveFileFilter {
  name: string;
  extensions: string[];
  mimeType?: string;
}

export interface SaveFileOptions {
  filename: string;
  blob: Blob;
  title?: string;
  filters?: SaveFileFilter[];
}

export interface SaveTextFileOptions {
  filename: string;
  content: string;
  title?: string;
  mimeType?: string;
  filters?: SaveFileFilter[];
}

export interface SaveDownloadPayloadOptions {
  title?: string;
  filters?: SaveFileFilter[];
}

interface BrowserFileSystemWritableFileStream {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

interface BrowserFileSystemFileHandle {
  createWritable(): Promise<BrowserFileSystemWritableFileStream>;
}

interface BrowserSavePickerOptions {
  suggestedName?: string;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
}

type BrowserWindowWithSavePicker = Window & {
  showSaveFilePicker?: (options?: BrowserSavePickerOptions) => Promise<BrowserFileSystemFileHandle>;
};

const NATIVE_SAVE_CHUNK_BYTES = 1024 * 1024;

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? "Unknown error");
}

function generateSaveSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `save-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeExtensions(extensions: string[]): string[] {
  return extensions.map((ext) => ext.trim().replace(/^\.+/, "")).filter((ext) => ext.length > 0);
}

function inferNativeFilters(
  filename: string,
  filters?: SaveFileFilter[],
): Array<{ name: string; extensions: string[] }> | undefined {
  if (filters && filters.length > 0) {
    const normalized = filters
      .map((filter) => ({
        name: filter.name,
        extensions: normalizeExtensions(filter.extensions),
      }))
      .filter((filter) => filter.extensions.length > 0);
    return normalized.length > 0 ? normalized : undefined;
  }
  const dotIndex = filename.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < filename.length - 1) {
    const ext = filename.slice(dotIndex + 1).trim();
    if (ext) return [{ name: "File", extensions: [ext] }];
  }
  return undefined;
}

function buildBrowserPickerTypes(
  filters: SaveFileFilter[] | undefined,
  fallbackMimeType: string,
): Array<{ description?: string; accept: Record<string, string[]> }> | undefined {
  if (!filters || filters.length === 0) return undefined;
  const types: Array<{ description?: string; accept: Record<string, string[]> }> = [];
  for (const filter of filters) {
    const extensions = normalizeExtensions(filter.extensions).map((ext) => `.${ext}`);
    if (extensions.length === 0) continue;
    const mime = filter.mimeType?.trim() || fallbackMimeType || "application/octet-stream";
    types.push({
      description: filter.name,
      accept: { [mime]: extensions },
    });
  }
  return types.length > 0 ? types : undefined;
}

export function canUseEmbeddedNativeTextFileSave(): boolean {
  return hasEmbeddedTauriIpc();
}

export async function saveFileToUserSelectedLocation(options: SaveFileOptions): Promise<SaveFileResult> {
  if (canUseEmbeddedNativeTextFileSave()) {
    const nativeFilters = inferNativeFilters(options.filename, options.filters);
    const picked = await invokeTauri<{ cancelled?: boolean; saveToken?: string; filename?: string }>(
      "local_file_save_pick",
      {
        title: options.title ?? "Save file",
        defaultPath: options.filename,
        ...(nativeFilters ? { filters: nativeFilters } : {}),
      },
    );
    if (picked?.cancelled || !picked?.saveToken) {
      return "cancelled";
    }

    const saveToken = picked.saveToken;
    const sessionId = generateSaveSessionId();
    const totalBytes = options.blob.size;

    try {
      if (totalBytes === 0) {
        await invokeTauri("local_file_save", {
          saveToken,
          base64: "",
          sessionId,
          append: false,
          complete: true,
        });
      } else {
        for (let offset = 0; offset < totalBytes; offset += NATIVE_SAVE_CHUNK_BYTES) {
          const end = Math.min(totalBytes, offset + NATIVE_SAVE_CHUNK_BYTES);
          const slice = options.blob.slice(offset, end);
          const chunkBytes = new Uint8Array(await slice.arrayBuffer());
          await invokeTauri("local_file_save", {
            saveToken,
            base64: bytesToBase64(chunkBytes),
            sessionId,
            append: offset > 0,
            complete: end >= totalBytes,
          });
        }
      }
      return "saved";
    } catch (writeError) {
      try {
        await invokeTauri("local_file_save_cleanup", { saveToken, sessionId });
      } catch (cleanupError) {
        throw new AggregateError(
          [writeError, cleanupError],
          `Failed to save file: ${errorMessage(writeError)}; cleanup also failed: ${errorMessage(cleanupError)}`,
        );
      }
      throw writeError;
    }
  }

  const picker = typeof window !== "undefined" ? (window as BrowserWindowWithSavePicker).showSaveFilePicker : undefined;

  if (typeof picker === "function") {
    const pickerTypes = buildBrowserPickerTypes(options.filters, options.blob.type || "application/octet-stream");
    let handle: BrowserFileSystemFileHandle;
    try {
      handle = await picker({
        suggestedName: options.filename,
        ...(pickerTypes ? { types: pickerTypes } : {}),
      });
    } catch (error) {
      if (error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError") {
        return "cancelled";
      }
      throw error;
    }

    const writable = await handle.createWritable();
    let writeError: unknown = null;
    try {
      await writable.write(options.blob);
    } catch (error) {
      writeError = error;
    }

    try {
      await writable.close();
    } catch (closeError) {
      if (writeError !== null) {
        throw new AggregateError(
          [writeError, closeError],
          `Failed to write saved file: ${errorMessage(writeError)}; close also failed: ${errorMessage(closeError)}`,
        );
      }
      throw closeError;
    }

    if (writeError !== null) {
      throw writeError;
    }
    return "saved";
  }

  triggerDownload({ blob: options.blob, filename: options.filename });
  return "downloaded";
}

export async function saveTextFileToUserSelectedLocation(options: SaveTextFileOptions): Promise<SaveTextFileResult> {
  const mimeType = options.mimeType ?? "text/plain;charset=utf-8";
  const blob = new Blob([options.content], { type: mimeType });
  const filters = options.filters?.map((filter) => ({
    ...filter,
    mimeType: filter.mimeType ?? options.mimeType,
  }));
  return saveFileToUserSelectedLocation({
    filename: options.filename,
    blob,
    title: options.title,
    filters,
  });
}

export async function saveDownloadPayloadToUserSelectedLocation(
  payload: DownloadPayload,
  options?: SaveDownloadPayloadOptions,
): Promise<SaveFileResult> {
  return saveFileToUserSelectedLocation({
    filename: payload.filename,
    blob: payload.blob,
    title: options?.title,
    filters: options?.filters,
  });
}
