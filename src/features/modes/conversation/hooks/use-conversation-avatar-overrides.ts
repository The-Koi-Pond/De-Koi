import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { spriteApi } from "../../../../shared/api/image-generation-api";
import { resolveGalleryFileUrl } from "../../../../shared/api/local-file-api";
import { storageApi } from "../../../../shared/api/storage-api";
import type { CharacterMap } from "../../shared/chat-ui/types";

interface AvatarOverrideRef {
  characterId: string;
  mode: "sprite" | "gallery";
  value: string;
}

interface SpriteListEntry {
  expression?: string;
  url?: string;
}

interface GalleryListEntry {
  id?: string;
  filename?: string | null;
  filePath?: string | null;
  url?: string | null;
}

function trimmedNonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function resolveAvatarOverrideUrl(ref: AvatarOverrideRef): Promise<string | null> {
  if (ref.mode === "sprite") {
    const sprites = await spriteApi.list<SpriteListEntry[]>(ref.characterId).catch(() => []);
    if (!Array.isArray(sprites)) return null;
    const matched = sprites.find((sprite) => sprite.expression === ref.value);
    return trimmedNonEmpty(matched?.url);
  }

  const galleryItems = await storageApi
    .list<GalleryListEntry>("character-gallery", { filters: { characterId: ref.characterId } })
    .catch(() => []);
  if (!Array.isArray(galleryItems)) return null;
  const matched = galleryItems.find((item) => item.id === ref.value);
  if (!matched) return null;

  const managedUrl = await resolveGalleryFileUrl(matched.filename, matched.filePath).catch(() => null);
  return managedUrl || trimmedNonEmpty(matched.url) || trimmedNonEmpty(matched.filePath);
}

/**
 * Resolve sprite/gallery conversation avatar overrides for characters in the active chat.
 * Populates `conversationAvatarSrc` on matching entries without mutating `baseCharacterMap`.
 */
export function useConversationAvatarOverrides(baseCharacterMap: CharacterMap): CharacterMap {
  const avatarOverrideRefs = useMemo<AvatarOverrideRef[]>(() => {
    const refs: AvatarOverrideRef[] = [];
    for (const [characterId, info] of baseCharacterMap.entries()) {
      const override = info.conversationAvatar;
      if (!override || (override.mode !== "sprite" && override.mode !== "gallery")) continue;
      const value = trimmedNonEmpty(override.value);
      if (!value) continue;
      refs.push({ characterId, mode: override.mode, value });
    }
    return refs;
  }, [baseCharacterMap]);

  const { data: resolvedUrls } = useQuery({
    queryKey: ["conversation-avatar-override", avatarOverrideRefs],
    enabled: avatarOverrideRefs.length > 0,
    staleTime: 0,
    queryFn: async () => {
      const entries = await Promise.all(
        avatarOverrideRefs.map(async (ref) => [ref.characterId, await resolveAvatarOverrideUrl(ref)] as const),
      );
      return new Map<string, string | null>(entries);
    },
  });

  return useMemo(() => {
    if (avatarOverrideRefs.length === 0 || !resolvedUrls || resolvedUrls.size === 0) {
      return baseCharacterMap;
    }
    const next: CharacterMap = new Map(baseCharacterMap);
    for (const [characterId, src] of resolvedUrls.entries()) {
      const existing = next.get(characterId);
      if (existing) {
        next.set(characterId, {
          ...existing,
          conversationAvatarSrc: src,
        });
      }
    }
    return next;
  }, [avatarOverrideRefs.length, baseCharacterMap, resolvedUrls]);
}
