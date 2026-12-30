import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { invokeTauri } from "./tauri-client";

export const personaApi = {
  activate: <T = Record<string, unknown>>(id: string) => invokeTauri<T>("persona_activate", { id }),
  uploadAvatar: <T = Record<string, unknown>>(id: string, avatar: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("persona_avatar_upload", {
        id,
        body: filename ? { avatar, filename } : { avatar },
      }),
      ["avatar", "avatar-thumbnail"],
    ),
};
