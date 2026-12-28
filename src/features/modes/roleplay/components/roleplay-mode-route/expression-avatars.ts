import { useCallback, useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { spriteApi } from "../../../../../shared/api/image-generation-api";
import { spriteKeys, type SpriteInfo } from "../../../../catalog/sprites/index";
import {
  getSpriteExpressionForCharacter,
  getSpriteExpressionForOwnerKey,
  normalizeSpriteExpressionMap,
} from "../../../../runtime/visuals/sprite-expression-lookup";
import {
  getSpriteOwnerId,
  getSpriteOwnerKind,
  makeSpriteOwnerKey,
} from "../../../../runtime/visuals/sprite-owner-keys";
import type { CharacterMap, ExpressionAvatarResolver, MessageWithSwipes } from "../../../shared/chat-ui/index";

const SPRITE_LIST_STALE_TIME_MS = 5 * 60_000;

function parseMessageExtraRecord(extra: unknown): Record<string, unknown> {
  if (typeof extra === "string") {
    try {
      const parsed: unknown = JSON.parse(extra);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return extra && typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {};
}

export function expressionAvatarOwnerKeysForRoleplay({
  chatCharIds,
  personaId,
  spriteOverlayOwnerKeys,
}: {
  chatCharIds: readonly string[];
  personaId?: string | null;
  spriteOverlayOwnerKeys: readonly string[];
}): string[] {
  const candidates: string[] = [...chatCharIds];
  if (personaId) {
    candidates.push(makeSpriteOwnerKey("persona", personaId));
  }
  candidates.push(...spriteOverlayOwnerKeys);

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const entry of candidates) {
    if (typeof entry !== "string") continue;
    const ownerKind = getSpriteOwnerKind(entry);
    const ownerId = getSpriteOwnerId(entry).trim();
    if (!ownerId) continue;
    const key = ownerKind === "persona" ? makeSpriteOwnerKey("persona", ownerId) : ownerId;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(key);
  }

  return normalized;
}

export function filterSpriteOverlayOwnerKeys({
  spriteCharacterIds,
  chatCharIds,
  personaId,
}: {
  spriteCharacterIds: readonly string[];
  chatCharIds: readonly string[];
  personaId?: string | null;
}): string[] {
  const chatCharIdSet = new Set(chatCharIds);
  const activePersonaId = typeof personaId === "string" ? personaId.trim() || null : null;
  const seen = new Set<string>();
  const filtered: string[] = [];

  for (const entry of spriteCharacterIds) {
    if (typeof entry !== "string") continue;
    const ownerKind = getSpriteOwnerKind(entry);
    const ownerId = getSpriteOwnerId(entry).trim();
    if (!ownerId) continue;
    if (ownerKind === "persona") {
      if (!activePersonaId || ownerId !== activePersonaId) continue;
    } else if (!chatCharIdSet.has(ownerId)) {
      continue;
    }
    const dedupKey = `${ownerKind}:${ownerId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    filtered.push(entry);
  }

  return filtered;
}

export function useRoleplayExpressionAvatars({
  enabled,
  chatCharIds,
  personaId,
  personaName,
  spriteOverlayOwnerKeys,
  characterMap,
  spriteExpressions,
}: {
  enabled: boolean;
  chatCharIds: readonly string[];
  personaId?: string | null;
  personaName?: string | null;
  spriteOverlayOwnerKeys: readonly string[];
  characterMap: CharacterMap;
  spriteExpressions: Record<string, string>;
}): ExpressionAvatarResolver | undefined {
  const ownerKeys = useMemo(
    () =>
      expressionAvatarOwnerKeysForRoleplay({
        chatCharIds,
        personaId,
        spriteOverlayOwnerKeys,
      }),
    [chatCharIds, personaId, spriteOverlayOwnerKeys],
  );

  const spriteMapByOwner = useQueries({
    queries: ownerKeys.map((ownerKey) => {
      const ownerKind = getSpriteOwnerKind(ownerKey);
      const ownerId = getSpriteOwnerId(ownerKey);
      return {
        queryKey: spriteKeys.list(ownerId, ownerKind),
        queryFn: () => spriteApi.list<SpriteInfo[]>(ownerId, { ownerType: ownerKind }),
        enabled,
        staleTime: SPRITE_LIST_STALE_TIME_MS,
      };
    }),
    combine: (results) => {
      const byOwner = new Map<string, Map<string, string>>();
      for (let index = 0; index < ownerKeys.length; index += 1) {
        const ownerKey = ownerKeys[index];
        const sprites = results[index]?.data;
        if (!ownerKey || !Array.isArray(sprites) || sprites.length === 0) continue;
        const expressions = new Map<string, string>();
        for (const sprite of sprites) {
          const expression = sprite.expression?.trim().toLowerCase();
          if (!expression || expression.startsWith("full_") || !sprite.url) continue;
          expressions.set(expression, sprite.url);
        }
        if (expressions.size > 0) {
          byOwner.set(ownerKey, expressions);
        }
      }
      return byOwner;
    },
  });

  const resolveExpressionAvatar = useCallback<ExpressionAvatarResolver>(
    (message: MessageWithSwipes, targetId: string) => {
      const ownerKind = getSpriteOwnerKind(targetId);
      const ownerId = getSpriteOwnerId(targetId).trim();
      if (!ownerId) return null;

      const normalizedKey = ownerKind === "persona" ? makeSpriteOwnerKey("persona", ownerId) : ownerId;
      const ownerSprites = spriteMapByOwner.get(normalizedKey);
      if (!ownerSprites || ownerSprites.size === 0) return null;

      const extra = parseMessageExtraRecord(message.extra);
      const messageExpressions = normalizeSpriteExpressionMap(extra.spriteExpressions);

      const expression =
        ownerKind === "persona"
          ? (getSpriteExpressionForOwnerKey(messageExpressions, normalizedKey, personaName) ??
            getSpriteExpressionForOwnerKey(spriteExpressions, normalizedKey, personaName))
          : (getSpriteExpressionForCharacter(messageExpressions, ownerId, characterMap.get(ownerId)?.name) ??
            getSpriteExpressionForCharacter(spriteExpressions, ownerId, characterMap.get(ownerId)?.name));

      if (!expression) return null;
      return ownerSprites.get(expression.trim().toLowerCase()) ?? null;
    },
    [characterMap, personaName, spriteExpressions, spriteMapByOwner],
  );

  return enabled ? resolveExpressionAvatar : undefined;
}
