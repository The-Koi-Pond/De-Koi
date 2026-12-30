import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { storageApi } from "./storage-api";
import { invokeTauri } from "./tauri-client";

export interface EmbeddedLorebookImportResult {
  lorebookId: string | null;
  entriesImported: number;
  reimported?: boolean;
  [key: string]: unknown;
}

export type CharacterUpdatePatch = Record<string, unknown>;

export const characterApi = {
  update: <T = Record<string, unknown>>(id: string, patch: CharacterUpdatePatch) =>
    storageApi.update<T>("characters", id, patch),

  restoreVersion: <T = Record<string, unknown>>(characterId: string, versionId: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_restore_version", { characterId, versionId }),
      ["avatar", "avatar-thumbnail"],
    ),

  uploadAvatar: <T = Record<string, unknown>>(id: string, avatar: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("character_avatar_upload", {
        id,
        body: filename ? { avatar, filename } : { avatar },
      }),
      ["avatar", "avatar-thumbnail"],
    ),

  removeAvatar: <T = Record<string, unknown>>(id: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(invokeTauri<T>("character_avatar_remove", { id }), [
      "avatar",
      "avatar-thumbnail",
    ]),

  importEmbeddedLorebook: (id: string) =>
    invokeTauri<EmbeddedLorebookImportResult>("character_embedded_lorebook_import", { id }),
};
