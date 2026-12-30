import { avatarFileUrlFromPath } from "../../shared/api/local-file-api";
import type { AvatarCropValue } from "../../shared/lib/utils";

export interface ChatSidebarCharacterAvatarSummary {
  id: string;
  data?: {
    name?: string | null;
    extensions?: {
      avatarCrop?: AvatarCropValue | null;
      conversationStatus?: unknown;
      [key: string]: unknown;
    } | null;
  } | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
}

export interface ChatSidebarCharacterAvatar {
  name: string;
  avatarUrl: string | null;
  avatarFilePath: string | null;
  avatarFilename: string | null;
  hasAvatarSource: boolean;
  avatarCrop: AvatarCropValue | null;
  conversationStatus?: string;
}

export function buildChatSidebarCharacterLookup(
  characters: readonly ChatSidebarCharacterAvatarSummary[] | undefined,
): Map<string, ChatSidebarCharacterAvatar> {
  const lookup = new Map<string, ChatSidebarCharacterAvatar>();
  if (!characters) return lookup;

  for (const character of characters) {
    const trimmedName = character.data?.name?.trim();
    const avatarFilePath = character.avatarFilePath ?? null;
    const avatarFilename = character.avatarFilename ?? null;
    const avatarUrl = avatarFileUrlFromPath(avatarFilename, avatarFilePath) ?? character.avatarPath ?? null;
    const extensions = character.data?.extensions;
    const conversationStatus =
      typeof extensions?.conversationStatus === "string" ? extensions.conversationStatus : undefined;

    lookup.set(character.id, {
      name: trimmedName || "Unknown",
      avatarUrl,
      avatarFilePath,
      avatarFilename,
      hasAvatarSource: Boolean(avatarUrl || avatarFilePath || avatarFilename),
      avatarCrop: extensions?.avatarCrop ?? null,
      ...(conversationStatus !== undefined ? { conversationStatus } : {}),
    });
  }

  return lookup;
}
