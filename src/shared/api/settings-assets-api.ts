import { MAX_FILE_SIZES } from "../../engine/contracts/constants/defaults";
import {
  dataUrlToUploadPayload,
  fileToUploadPayload,
  FONT_UPLOAD_SIZE_ERROR,
  IMAGE_UPLOAD_SIZE_ERROR,
  MAX_IMAGE_UPLOAD_BYTES,
} from "./file-payload";
import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { remoteRuntimeTarget } from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

const MOBILE_USER_AGENT_PATTERN = /android|iphone|ipad|ipod|mobile/i;

function isMobileUserAgent(): boolean {
  if (typeof navigator === "undefined") return false;
  return MOBILE_USER_AGENT_PATTERN.test(navigator.userAgent ?? "");
}

export const fontsApi = {
  list: <T = unknown>() => invokeTauri<T>("fonts_list"),

  downloadGoogle: <T = unknown>(family: string) => invokeTauri<T>("fonts_google_download", { family }),

  upload: async <T = unknown>(file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_FILE_SIZES.FONT_UPLOAD,
      tooLargeMessage: FONT_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("fonts_upload", { body: { file: payload } }),
      "font",
    );
  },

  openFolder: () => invokeTauri<unknown>("fonts_open_folder"),

  folderCapability: (): "supported" | "unsupported" | "error" => {
    try {
      if (remoteRuntimeTarget()) return "unsupported";
    } catch {
      return "error";
    }
    if (isMobileUserAgent()) return "unsupported";
    return "supported";
  },
};

export const backgroundsApi = {
  list: <T = unknown>() => invokeTauri<T>("backgrounds_list"),

  tags: <T = unknown>() => invokeTauri<T>("backgrounds_tags"),

  upload: async <T = unknown>(file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("background_upload", { body: { file: payload } }),
      "background",
    );
  },

  uploadDataUrl: async <T = unknown>(dataUrl: string, filename: string) => {
    const payload = dataUrlToUploadPayload(dataUrl, filename, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      tooLargeMessage: IMAGE_UPLOAD_SIZE_ERROR,
    });
    return invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("background_upload", { body: { file: payload } }),
      "background",
    );
  },

  delete: <T = unknown>(filename: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(invokeTauri<T>("background_delete", { filename }), "background"),

  updateTags: <T = unknown>(filename: string, tags: string[]) =>
    invokeTauri<T>("background_tags_update", { filename, tags }),

  rename: <T = unknown>(filename: string, name: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(invokeTauri<T>("background_rename", { filename, name }), "background"),
};
