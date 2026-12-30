import { invokeTauri } from "./tauri-client";

export const lorebookFolderApi = {
  reorder: <T = unknown>(input: { lorebookId: string; folderIds: string[]; parentFolderId: string | null }) =>
    invokeTauri<T>("lorebook_folder_reorder", {
      lorebookId: input.lorebookId,
      orderedIds: input.folderIds,
      parentFolderId: input.parentFolderId,
    }),
};
