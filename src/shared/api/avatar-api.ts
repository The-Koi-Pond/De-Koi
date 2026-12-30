import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { invokeTauri } from "./tauri-client";

interface NpcAvatarUploadResponse {
  chatId?: string;
  name?: string;
  avatarPath: string;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
}

export const npcAvatarApi = {
  upload: <T = NpcAvatarUploadResponse>(chatId: string, name: string, avatar: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("npc_avatar_upload", { chatId, body: { name, avatar } }),
      ["avatar", "avatar-thumbnail"],
    ),
};
