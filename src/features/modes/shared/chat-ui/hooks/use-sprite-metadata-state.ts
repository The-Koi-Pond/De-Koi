import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chat, Message, SpritePlacement, SpriteSide } from "../../../../../engine/contracts/types/chat";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useUpdateChatMetadata, useUpdateMessageExtra } from "../../../../catalog/chats/index";
import { normalizeSpriteDisplayModes, type SpriteDisplayMode } from "../../../../runtime/visuals/sprite-display-modes";
import {
  clampSpritePlacement,
  mirrorSpritePlacements,
  normalizeSpritePlacements,
  type SpritePlacementMap,
} from "../../../../runtime/visuals/sprite-placement";

const EXPRESSION_SAVE_DEBOUNCE_MS = 1000;
const PLACEMENT_SAVE_DEBOUNCE_MS = 250;
const SPRITE_SCALE_MIN = 0.5;
const SPRITE_SCALE_MAX = 1.75;
const SPRITE_OPACITY_MIN = 0.15;
const SPRITE_OPACITY_MAX = 1;

function parseSpriteExpressions(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) {
      result[key] = value.trim();
    }
  }
  return result;
}

function parseMessageExtra(extra: unknown): Record<string, unknown> | null {
  if (!extra) return null;
  if (typeof extra === "string") {
    try {
      const parsed = JSON.parse(extra) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : null;
}

function findLatestAssistantMessage(messages: readonly Message[] | undefined): Message | null {
  if (!messages || messages.length === 0) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "assistant") {
      return message;
    }
  }
  return null;
}

interface UseSpriteMetadataStateOptions {
  chat: Pick<Chat, "id"> | null | undefined;
  chatMeta: Record<string, unknown>;
  messages: readonly Message[] | undefined;
}

interface SpriteMetadataState {
  spriteCharacterIds: string[];
  spriteDisplayModes: SpriteDisplayMode[];
  spritePosition: SpriteSide;
  spriteScale: number;
  spriteOpacity: number;
  spriteExpressions: Record<string, string>;
  spritePlacements: SpritePlacementMap;
  handleExpressionChange: (characterId: string, expression: string, options?: { immediate?: boolean }) => void;
  handleSpritePlacementChange: (characterId: string, placement: SpritePlacement) => void;
  handleResetSpritePlacements: () => void;
  handleSetSpritePosition: (side: SpriteSide) => void;
  handleToggleSpritePosition: () => void;
}

export function useSpriteMetadataState({
  chat,
  chatMeta,
  messages,
}: UseSpriteMetadataStateOptions): SpriteMetadataState {
  const chatId = chat?.id ?? null;
  const roleplaySpriteScale = useUIStore((state) => state.roleplaySpriteScale);
  const updateMeta = useUpdateChatMetadata();
  const updateMessageExtra = useUpdateMessageExtra(chatId);

  const updateMetaRef = useRef(updateMeta);
  updateMetaRef.current = updateMeta;
  const updateMessageExtraRef = useRef(updateMessageExtra);
  updateMessageExtraRef.current = updateMessageExtra;

  const spriteCharacterIds = useMemo(() => {
    if (!Array.isArray(chatMeta.spriteCharacterIds)) return [];
    return chatMeta.spriteCharacterIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  }, [chatMeta.spriteCharacterIds]);

  const spriteDisplayModes = useMemo(
    () => normalizeSpriteDisplayModes(chatMeta.spriteDisplayModes),
    [chatMeta.spriteDisplayModes],
  );

  const spritePosition: SpriteSide = chatMeta.spritePosition === "left" ? "left" : "right";

  const spriteScale = useMemo(() => {
    const raw =
      typeof chatMeta.spriteScale === "number" && Number.isFinite(chatMeta.spriteScale)
        ? chatMeta.spriteScale
        : roleplaySpriteScale;
    const safe = Number.isFinite(raw) ? raw : 1;
    return Math.max(SPRITE_SCALE_MIN, Math.min(SPRITE_SCALE_MAX, safe));
  }, [chatMeta.spriteScale, roleplaySpriteScale]);

  const spriteOpacity = useMemo(() => {
    const raw =
      typeof chatMeta.spriteOpacity === "number" && Number.isFinite(chatMeta.spriteOpacity)
        ? chatMeta.spriteOpacity
        : 1;
    return Math.max(SPRITE_OPACITY_MIN, Math.min(SPRITE_OPACITY_MAX, raw));
  }, [chatMeta.spriteOpacity]);

  const latestAssistantMessage = useMemo(() => findLatestAssistantMessage(messages), [messages]);
  const latestAssistantMessageIdRef = useRef<string | null>(null);
  latestAssistantMessageIdRef.current = latestAssistantMessage?.id ?? null;

  const persistedExpressions = useMemo(() => {
    const msgExtra = parseMessageExtra(latestAssistantMessage?.extra);
    const msgExpressions = parseSpriteExpressions(msgExtra?.spriteExpressions);
    if (Object.keys(msgExpressions).length > 0) {
      return msgExpressions;
    }
    return parseSpriteExpressions(chatMeta.spriteExpressions);
  }, [chatMeta.spriteExpressions, latestAssistantMessage?.extra]);

  const persistedPlacements = useMemo(
    () => normalizeSpritePlacements(chatMeta.spritePlacements),
    [chatMeta.spritePlacements],
  );

  const [optimisticExpressions, setOptimisticExpressions] = useState<Record<string, string> | null>(null);
  const [optimisticPlacements, setOptimisticPlacements] = useState<SpritePlacementMap | null>(null);

  const expressionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const placementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingExpressionsRef = useRef<Record<string, string> | null>(null);
  const pendingPlacementsRef = useRef<SpritePlacementMap | null>(null);

  const clearTimers = useCallback(() => {
    if (expressionTimerRef.current !== null) {
      clearTimeout(expressionTimerRef.current);
      expressionTimerRef.current = null;
    }
    if (placementTimerRef.current !== null) {
      clearTimeout(placementTimerRef.current);
      placementTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearTimers();
    pendingExpressionsRef.current = null;
    pendingPlacementsRef.current = null;
    setOptimisticExpressions(null);
    setOptimisticPlacements(null);
    return clearTimers;
  }, [chatId, clearTimers]);

  useEffect(() => {
    if (!pendingExpressionsRef.current) {
      setOptimisticExpressions(null);
    }
  }, [persistedExpressions]);

  useEffect(() => {
    if (!pendingPlacementsRef.current) {
      setOptimisticPlacements(null);
    }
  }, [persistedPlacements]);

  const spriteExpressions = optimisticExpressions ?? persistedExpressions;
  const spritePlacements = optimisticPlacements ?? persistedPlacements;

  const handleExpressionChange = useCallback(
    (characterId: string, expression: string, options?: { immediate?: boolean }) => {
      if (!chatId) return;
      const base = pendingExpressionsRef.current ?? persistedExpressions;
      const next: Record<string, string> = { ...base, [characterId]: expression };
      pendingExpressionsRef.current = next;
      setOptimisticExpressions(next);

      if (expressionTimerRef.current !== null) {
        clearTimeout(expressionTimerRef.current);
        expressionTimerRef.current = null;
      }

      const commit = () => {
        expressionTimerRef.current = null;
        const payload = pendingExpressionsRef.current ?? next;
        pendingExpressionsRef.current = null;
        updateMetaRef.current.mutate({ id: chatId, spriteExpressions: payload });
        const targetMessageId = latestAssistantMessageIdRef.current;
        if (targetMessageId) {
          updateMessageExtraRef.current.mutate({
            messageId: targetMessageId,
            extra: { spriteExpressions: payload },
          });
        }
      };

      if (options?.immediate) {
        commit();
      } else {
        expressionTimerRef.current = setTimeout(commit, EXPRESSION_SAVE_DEBOUNCE_MS);
      }
    },
    [chatId, persistedExpressions],
  );

  const handleSpritePlacementChange = useCallback(
    (characterId: string, placement: SpritePlacement) => {
      if (!chatId) return;
      const base = pendingPlacementsRef.current ?? persistedPlacements;
      const next: SpritePlacementMap = {
        ...base,
        [characterId]: clampSpritePlacement(placement),
      };
      pendingPlacementsRef.current = next;
      setOptimisticPlacements(next);

      if (placementTimerRef.current !== null) {
        clearTimeout(placementTimerRef.current);
        placementTimerRef.current = null;
      }

      placementTimerRef.current = setTimeout(() => {
        placementTimerRef.current = null;
        const payload = pendingPlacementsRef.current ?? next;
        pendingPlacementsRef.current = null;
        updateMetaRef.current.mutate({ id: chatId, spritePlacements: payload });
      }, PLACEMENT_SAVE_DEBOUNCE_MS);
    },
    [chatId, persistedPlacements],
  );

  const handleResetSpritePlacements = useCallback(() => {
    if (!chatId) return;
    if (placementTimerRef.current !== null) {
      clearTimeout(placementTimerRef.current);
      placementTimerRef.current = null;
    }
    pendingPlacementsRef.current = null;
    setOptimisticPlacements({});
    updateMetaRef.current.mutate({ id: chatId, spritePlacements: {} });
  }, [chatId]);

  const handleSetSpritePosition = useCallback(
    (side: SpriteSide) => {
      if (!chatId || side === spritePosition) return;
      if (placementTimerRef.current !== null) {
        clearTimeout(placementTimerRef.current);
        placementTimerRef.current = null;
      }
      const currentPlacements = pendingPlacementsRef.current ?? optimisticPlacements ?? persistedPlacements;
      pendingPlacementsRef.current = null;

      if (Object.keys(currentPlacements).length > 0) {
        const mirrored = mirrorSpritePlacements(currentPlacements);
        setOptimisticPlacements(mirrored);
        updateMetaRef.current.mutate({
          id: chatId,
          spritePosition: side,
          spritePlacements: mirrored,
        });
      } else {
        updateMetaRef.current.mutate({ id: chatId, spritePosition: side });
      }
    },
    [chatId, optimisticPlacements, persistedPlacements, spritePosition],
  );

  const handleToggleSpritePosition = useCallback(() => {
    handleSetSpritePosition(spritePosition === "left" ? "right" : "left");
  }, [handleSetSpritePosition, spritePosition]);

  return {
    spriteCharacterIds,
    spriteDisplayModes,
    spritePosition,
    spriteScale,
    spriteOpacity,
    spriteExpressions,
    spritePlacements,
    handleExpressionChange,
    handleSpritePlacementChange,
    handleResetSpritePlacements,
    handleSetSpritePosition,
    handleToggleSpritePosition,
  };
}
