import { Channel } from "@tauri-apps/api/core";
import { ApiError } from "./api-errors";
import { downloadPayloadFromApiValue, type DownloadPayload } from "./download-payload";
import { fileToUploadPayload } from "./file-payload";
import { invalidateRemoteManagedAssetObjectUrlsAfter, type RemoteManagedAssetKind } from "./local-file-api";
import {
  readRemoteError,
  remoteFetchInit,
  remotePrivilegedHeaders,
  remoteRuntimeTarget,
  streamRemoteFormEvents,
} from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

export type ProfileExportFormat = "native" | "compatible" | "zip";

export interface ProfileImportProgressEvent {
  type: string;
  data?: unknown;
}

export interface ManagedBackup {
  name: string;
  createdAt: string;
}

interface ProfileImportFileOptions {
  previewFingerprint?: string;
  onProgress?: (event: ProfileImportProgressEvent) => void;
}

interface ProfileImportUploadOptions {
  onProgress?: (event: ProfileImportProgressEvent) => void;
}

const PROFILE_IMPORT_ASSET_KINDS: RemoteManagedAssetKind[] = [
  "avatar",
  "avatar-thumbnail",
  "background",
  "gallery",
  "lorebook",
  "sprite",
];

function fallbackProfileExportFilename(format: ProfileExportFormat): string {
  if (format === "compatible") return "de-koi-compatible-export.zip";
  if (format === "zip") return "de-koi-profile.zip";
  return "de-koi-profile.json";
}

function filenameFromContentDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded) return decoded;
    } catch {
      // Fall through to standard filename parsing.
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  const name = plainMatch?.[1]?.trim();
  return name || fallback;
}

function assertLocalProfilePathSupported(): void {
  if (remoteRuntimeTarget()) {
    throw new ApiError("Importing from a local file path is only available in the desktop app.", 400, {
      code: "remote_local_path_unsupported",
    });
  }
}

function normalizeProgressEvent(event: unknown): ProfileImportProgressEvent | null {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const record = event as { type?: unknown; data?: unknown };
  if (typeof record.type !== "string" || !record.type) return null;
  return {
    type: record.type,
    ...(record.data !== undefined ? { data: record.data } : {}),
  };
}

async function importProfileFileWithProgress<T = unknown>(
  path: string,
  onProgress?: (event: ProfileImportProgressEvent) => void,
  previewFingerprint?: string,
): Promise<T> {
  assertLocalProfilePathSupported();
  const channel = new Channel<unknown>((event) => {
    const normalized = normalizeProgressEvent(event);
    if (normalized) onProgress?.(normalized);
  });
  return invalidateRemoteManagedAssetObjectUrlsAfter(
    invokeTauri<T>(
      "profile_import_file_events",
      {
        path,
        ...(previewFingerprint !== undefined ? { previewFingerprint } : {}),
        onEvent: channel,
      },
      { timeoutMs: null },
    ),
    PROFILE_IMPORT_ASSET_KINDS,
  );
}

async function importProfileUploadWithProgress<T = unknown>(
  file: File,
  onProgress?: (event: ProfileImportProgressEvent) => void,
): Promise<T> {
  const target = remoteRuntimeTarget();
  if (target) {
    const form = new FormData();
    form.append("file", file, file.name);
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      (async () => {
        let doneData: T | undefined;
        for await (const raw of streamRemoteFormEvents("/api/profile/import/events", form, { privileged: true })) {
          const event = normalizeProgressEvent(raw);
          if (!event) continue;
          onProgress?.(event);
          if (event.type === "done") {
            doneData = event.data as T;
          }
        }
        if (doneData === undefined) {
          throw new ApiError("Profile import finished without a final result.", 500);
        }
        return doneData;
      })(),
      PROFILE_IMPORT_ASSET_KINDS,
    );
  }

  const uploaded = await fileToUploadPayload(file);
  return invalidateRemoteManagedAssetObjectUrlsAfter(
    invokeTauri<T>("profile_import_upload", { filename: uploaded.name, base64: uploaded.base64 }, { timeoutMs: null }),
    PROFILE_IMPORT_ASSET_KINDS,
  );
}

export const profileApi = {
  exportProfile: async (format: ProfileExportFormat = "native"): Promise<DownloadPayload> => {
    const fallbackFilename = fallbackProfileExportFilename(format);
    const target = remoteRuntimeTarget();
    if (target) {
      const response = await fetch(
        `${target.baseUrl}/api/profile/export?format=${encodeURIComponent(format)}`,
        remoteFetchInit({
          method: "GET",
          headers: remotePrivilegedHeaders(target),
        }),
      );
      if (!response.ok) {
        throw await readRemoteError(response);
      }
      const filename = filenameFromContentDisposition(response.headers.get("content-disposition"), fallbackFilename);
      const blob = await response.blob();
      return { blob, filename };
    }

    const value = await invokeTauri<unknown>("profile_export", { format });
    return downloadPayloadFromApiValue(value, fallbackFilename);
  },

  importProfile: <T = unknown>(envelope: unknown): Promise<T> =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("profile_import", { envelope }, { timeoutMs: null }),
      PROFILE_IMPORT_ASSET_KINDS,
    ),

  previewProfileFile: <T = unknown>(path: string): Promise<T> => {
    assertLocalProfilePathSupported();
    return invokeTauri<T>("profile_import_preview_file", { path }, { timeoutMs: null });
  },

  importProfileFileWithProgress,

  importProfileFile: <T = unknown>(path: string, options?: ProfileImportFileOptions): Promise<T> =>
    importProfileFileWithProgress<T>(path, options?.onProgress, options?.previewFingerprint),

  previewProfileUpload: async <T = unknown>(file: File): Promise<T> => {
    const target = remoteRuntimeTarget();
    if (target) {
      const form = new FormData();
      form.append("file", file, file.name);
      const response = await fetch(
        `${target.baseUrl}/api/profile/import/preview`,
        remoteFetchInit({
          method: "POST",
          headers: remotePrivilegedHeaders(target),
          body: form,
        }),
      );
      if (!response.ok) {
        throw await readRemoteError(response);
      }
      return (await response.json()) as T;
    }

    const uploaded = await fileToUploadPayload(file);
    return invokeTauri<T>(
      "profile_import_preview_upload",
      { filename: uploaded.name, base64: uploaded.base64 },
      { timeoutMs: null },
    );
  },

  importProfileUploadWithProgress,

  importProfileUpload: <T = unknown>(file: File, options?: ProfileImportUploadOptions): Promise<T> => {
    if (options?.onProgress) {
      return importProfileUploadWithProgress<T>(file, options.onProgress);
    }
    const target = remoteRuntimeTarget();
    if (target) {
      const form = new FormData();
      form.append("file", file, file.name);
      return invalidateRemoteManagedAssetObjectUrlsAfter(
        (async () => {
          const response = await fetch(
            `${target.baseUrl}/api/profile/import`,
            remoteFetchInit({
              method: "POST",
              headers: remotePrivilegedHeaders(target),
              body: form,
            }),
          );
          if (!response.ok) {
            throw await readRemoteError(response);
          }
          return (await response.json()) as T;
        })(),
        PROFILE_IMPORT_ASSET_KINDS,
      );
    }
    return importProfileUploadWithProgress<T>(file);
  },
};

export const backupApi = {
  createBackup: () =>
    invokeTauri<{ success: boolean; backupName: string }>("backup_create", undefined, { timeoutMs: null }),

  listBackups: () => invokeTauri<ManagedBackup[]>("backup_list"),

  deleteBackup: (name: string) => invokeTauri<{ success: boolean; deleted: boolean }>("backup_delete", { name }),

  downloadBackup: async (name?: string): Promise<DownloadPayload> => {
    const value = await invokeTauri<unknown>("backup_download", name ? { name } : undefined, { timeoutMs: null });
    return downloadPayloadFromApiValue(value, "de-koi-backup.zip");
  },
};
