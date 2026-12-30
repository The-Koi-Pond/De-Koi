import { Channel } from "@tauri-apps/api/core";
import { MAX_FILE_SIZES } from "../../engine/contracts/constants/defaults";
import {
  CHARACTER_IMPORT_SIZE_ERROR,
  CHAT_IMPORT_SIZE_ERROR,
  fileToUploadPayload,
  formDataToJson,
} from "./file-payload";
import {
  invalidateRemoteManagedAssetObjectUrls,
  invalidateRemoteManagedAssetObjectUrlsAfter,
  type RemoteManagedAssetKind,
} from "./local-file-api";
import { remoteRuntimeTarget, streamRemoteJsonEvents } from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

export interface ImportFilePayload {
  file: File;
  fields?: Record<string, unknown>;
}

const ALL_IMPORT_ASSET_KINDS: RemoteManagedAssetKind[] = [
  "avatar",
  "avatar-thumbnail",
  "background",
  "entity-image",
  "gallery",
  "lorebook",
  "sprite",
];

const CHARACTER_IMPORT_ASSET_KINDS: RemoteManagedAssetKind[] = ["avatar", "avatar-thumbnail", "lorebook"];

const BULK_IMPORT_ASSET_KINDS: RemoteManagedAssetKind[] = [
  "avatar",
  "avatar-thumbnail",
  "background",
  "gallery",
  "lorebook",
  "sprite",
];

function unwrapFileInput(input: File | ImportFilePayload): { file: File; fields?: Record<string, unknown> } {
  if (typeof File !== "undefined" && input instanceof File) {
    return { file: input };
  }
  return input as ImportFilePayload;
}

async function buildFileImportBody(
  input: File | ImportFilePayload,
  maxBytes: number,
  tooLargeMessage: string,
): Promise<Record<string, unknown>> {
  const { file, fields } = unwrapFileInput(input);
  const uploaded = await fileToUploadPayload(file, { maxBytes, tooLargeMessage });
  return {
    ...(fields ?? {}),
    file: uploaded,
  };
}

function normalizeBulkEvent(event: unknown): { type?: string; data?: unknown } | null {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const record = event as { type?: unknown; data?: unknown };
  return {
    ...(typeof record.type === "string" ? { type: record.type } : {}),
    ...(record.data !== undefined ? { data: record.data } : {}),
  };
}

async function* stBulkRunEvents(
  payload: unknown,
  signal?: AbortSignal,
): AsyncGenerator<{ type?: string; data?: unknown }> {
  let sawDone = false;
  let failed = false;

  try {
    if (remoteRuntimeTarget()) {
      for await (const raw of streamRemoteJsonEvents("/api/import/st-bulk/run", payload, {
        signal,
        privileged: true,
      })) {
        const event = normalizeBulkEvent(raw);
        if (!event) continue;
        if (event.type === "done") sawDone = true;
        if (event.type === "error") failed = true;
        yield event;
      }
      return;
    }

    const queue: Array<{ type?: string; data?: unknown }> = [];
    let notify: (() => void) | null = null;
    let settled = false;
    let invokeError: unknown = null;

    const wake = () => {
      const fn = notify;
      notify = null;
      fn?.();
    };

    const onAbort = () => wake();
    signal?.addEventListener("abort", onAbort, { once: true });

    const channel = new Channel<unknown>((raw) => {
      const event = normalizeBulkEvent(raw);
      if (!event) return;
      if (event.type === "done") sawDone = true;
      if (event.type === "error") failed = true;
      queue.push(event);
      wake();
    });

    void invokeTauri<void>("import_st_bulk_run_events", { payload, onEvent: channel }).then(
      () => {
        settled = true;
        wake();
      },
      (error: unknown) => {
        settled = true;
        failed = true;
        invokeError = error;
        wake();
      },
    );

    try {
      while (true) {
        while (queue.length > 0) {
          const event = queue.shift()!;
          yield event;
          if (event.type === "done" || event.type === "error") return;
        }
        if (signal?.aborted) return;
        if (settled) {
          if (invokeError !== null) throw invokeError;
          return;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (sawDone && !failed && !signal?.aborted) {
      for (const kind of BULK_IMPORT_ASSET_KINDS) {
        invalidateRemoteManagedAssetObjectUrls(kind);
      }
    }
  }
}

export const importApi = {
  marinara: <T = unknown>(envelope: unknown): Promise<T> =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_marinara", { envelope }, { timeoutMs: null }),
      ALL_IMPORT_ASSET_KINDS,
    ),

  marinaraFile: async <T = unknown>(input: File | ImportFilePayload): Promise<T> => {
    const body = await buildFileImportBody(input, MAX_FILE_SIZES.CHARACTER_IMPORT, CHARACTER_IMPORT_SIZE_ERROR);
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_marinara_file", { body }, { timeoutMs: null }),
      ALL_IMPORT_ASSET_KINDS,
    );
  },

  stCharacterJson: <T = unknown>(body: unknown): Promise<T> =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_st_character", { body }, { timeoutMs: null }),
      CHARACTER_IMPORT_ASSET_KINDS,
    ),

  stCharacterFile: async <T = unknown>(input: File | ImportFilePayload): Promise<T> => {
    const body = await buildFileImportBody(input, MAX_FILE_SIZES.CHARACTER_IMPORT, CHARACTER_IMPORT_SIZE_ERROR);
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_st_character", { body }, { timeoutMs: null }),
      CHARACTER_IMPORT_ASSET_KINDS,
    );
  },

  stCharacterBatch: async <T = unknown>(formData: FormData): Promise<T> => {
    const body = await formDataToJson(formData, {
      maxBytes: MAX_FILE_SIZES.CHARACTER_IMPORT,
      tooLargeMessage: CHARACTER_IMPORT_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_st_character_batch", { body }, { timeoutMs: null }),
      CHARACTER_IMPORT_ASSET_KINDS,
    );
  },

  stCharacterInspect: async <T = unknown>(formData: FormData): Promise<T> => {
    const body = await formDataToJson(formData, {
      maxBytes: MAX_FILE_SIZES.CHARACTER_IMPORT,
      tooLargeMessage: CHARACTER_IMPORT_SIZE_ERROR,
    });
    return invokeTauri<T>("import_st_character_inspect", { body });
  },

  stChat: async <T = unknown>(input: File | ImportFilePayload): Promise<T> => {
    const body = await buildFileImportBody(input, MAX_FILE_SIZES.CHAT_JSONL, CHAT_IMPORT_SIZE_ERROR);
    return invokeTauri<T>("import_st_chat", { body }, { timeoutMs: null });
  },

  stChatIntoGroup: async <T = unknown>(chatId: string, file: File): Promise<T> => {
    const uploaded = await fileToUploadPayload(file, {
      maxBytes: MAX_FILE_SIZES.CHAT_JSONL,
      tooLargeMessage: CHAT_IMPORT_SIZE_ERROR,
    });
    return invokeTauri<T>("import_st_chat_into_group", { body: { chatId, file: uploaded } }, { timeoutMs: null });
  },

  stPreset: <T = unknown>(payload: unknown): Promise<T> =>
    invokeTauri<T>("import_st_preset", { payload }, { timeoutMs: null }),

  stLorebook: <T = unknown>(payload: unknown): Promise<T> =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_st_lorebook", { payload }, { timeoutMs: null }),
      ["lorebook"],
    ),

  stBulkScan: <T = unknown>(payload: unknown): Promise<T> =>
    invokeTauri<T>("import_st_bulk_scan", { payload }, { timeoutMs: null }),

  stBulkRun: <T = unknown>(payload: unknown): Promise<T> =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("import_st_bulk_run", { payload }, { timeoutMs: null }),
      BULK_IMPORT_ASSET_KINDS,
    ),

  stBulkRunEvents,

  listDirectory: <T = unknown>(path: string): Promise<T> => invokeTauri<T>("import_list_directory", { path }),

  pickDirectory: <T = unknown>(): Promise<T> => invokeTauri<T>("import_pick_directory"),
};
