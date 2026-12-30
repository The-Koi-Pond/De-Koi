import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { AgentResult } from "../../../../engine/contracts/types/agent";
import type { SpritePlacement, SpriteSide } from "../../../../engine/contracts/types/chat";
import { detectExpression } from "../../../../engine/shared/expressions/detect-expression";
import { usePresence } from "../../../../shared/hooks/use-presence";
import { motionStyle } from "../../../../shared/lib/motion";
import { cn } from "../../../../shared/lib/utils";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useSprites } from "../../../catalog/sprites/index";
import {
  hasSpriteDisplayMode,
  isFullBodySpriteExpression,
  normalizeSpriteDisplayModes,
  type SpriteDisplayMode,
} from "../sprite-display-modes";
import { getSpriteExpressionForOwnerKey, spriteUrlForExpression } from "../sprite-expression-lookup";
import { getCharacterIdFromSpriteOwnerKey, getSpriteOwnerId, getSpriteOwnerKind } from "../sprite-owner-keys";
import { clampSpritePlacement, getDefaultSpritePlacement, type SpritePlacementMap } from "../sprite-placement";

type SpriteTransition = "crossfade" | "bounce" | "shake" | "hop" | "none";

interface SpriteExpressionState {
  expression: string;
  transition: SpriteTransition;
}

interface SpriteOverlayProps {
  characterIds: string[];
  messages: Array<{ role: string; characterId?: string | null; content: string }>;
  side: SpriteSide | "center";
  spriteDisplayModes?: SpriteDisplayMode[];
  spriteExpressions?: Record<string, string>;
  spritePlacements?: SpritePlacementMap;
  editing?: boolean;
  onPlacementChange?: (characterId: string, placement: SpritePlacement) => void;
  fullBodyOnly?: boolean;
  spriteScale?: number;
  spriteOpacity?: number;
}

interface ActiveDragState {
  ownerKey: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPlacement: SpritePlacement;
  currentPlacement: SpritePlacement;
}

const VALID_TRANSITIONS = new Set<SpriteTransition>(["crossfade", "bounce", "shake", "hop", "none"]);

const EXIT_DURATIONS: Record<SpriteTransition, number> = {
  crossfade: 300,
  bounce: 250,
  shake: 200,
  hop: 200,
  none: 0,
};

const ENTER_CLASSES: Record<SpriteTransition, string> = {
  crossfade: "sprite-enter-crossfade",
  bounce: "sprite-enter-bounce",
  shake: "sprite-enter-shake",
  hop: "sprite-enter-hop",
  none: "",
};

function normalizeTransition(value: unknown): SpriteTransition {
  if (typeof value === "string" && VALID_TRANSITIONS.has(value as SpriteTransition)) {
    return value as SpriteTransition;
  }
  return "crossfade";
}

function findMatchingOwnerKey(rawCharacterId: string, visibleIds: readonly string[]): string | null {
  const trimmed = rawCharacterId.trim();
  if (!trimmed) return null;

  if (visibleIds.includes(trimmed)) {
    return trimmed;
  }

  const incomingCharId = getCharacterIdFromSpriteOwnerKey(trimmed);
  for (const ownerKey of visibleIds) {
    const ownerCharId = getCharacterIdFromSpriteOwnerKey(ownerKey);
    if (
      ownerCharId !== null &&
      (ownerCharId === trimmed || (incomingCharId !== null && ownerCharId === incomingCharId))
    ) {
      return ownerKey;
    }
    if (
      getSpriteOwnerKind(ownerKey) === getSpriteOwnerKind(trimmed) &&
      getSpriteOwnerId(ownerKey) === getSpriteOwnerId(trimmed)
    ) {
      return ownerKey;
    }
  }

  return null;
}

function CharacterSprite({
  ownerKey,
  expression,
  transition,
  placement,
  index,
  editing,
  isDragging,
  fullBodyOnly,
  resolvedSpriteDisplayModes,
  usesFullBodyLayout,
  clampedOpacity,
  onStartDrag,
}: {
  ownerKey: string;
  expression: string;
  transition: SpriteTransition;
  placement: SpritePlacement;
  index: number;
  editing: boolean;
  isDragging: boolean;
  fullBodyOnly: boolean;
  resolvedSpriteDisplayModes: readonly SpriteDisplayMode[];
  usesFullBodyLayout: boolean;
  clampedOpacity: number;
  onStartDrag: (ownerKey: string, placement: SpritePlacement, event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const ownerId = getSpriteOwnerId(ownerKey);
  const ownerKind = getSpriteOwnerKind(ownerKey);
  const { data: sprites } = useSprites(ownerId, ownerKind);

  const spriteUrl = useMemo(() => {
    if (!sprites || sprites.length === 0) return null;

    const includeExpressions = !fullBodyOnly && hasSpriteDisplayMode(resolvedSpriteDisplayModes, "expressions");
    const includeFullBody = fullBodyOnly || hasSpriteDisplayMode(resolvedSpriteDisplayModes, "full-body");

    const expressionSprites = includeExpressions
      ? sprites.filter((sprite) => !isFullBodySpriteExpression(sprite.expression))
      : [];
    const fullBodySprites = includeFullBody
      ? sprites.filter((sprite) => isFullBodySpriteExpression(sprite.expression))
      : [];

    return spriteUrlForExpression(fullBodyOnly ? [fullBodySprites] : [expressionSprites, fullBodySprites], expression);
  }, [expression, fullBodyOnly, resolvedSpriteDisplayModes, sprites]);

  const activeItems = useMemo(
    () => (spriteUrl ? [{ url: spriteUrl, expression, transition }] : []),
    [expression, spriteUrl, transition],
  );

  const frames = usePresence(
    activeItems,
    (item) => item.url,
    (item) => EXIT_DURATIONS[item.transition],
    "wait",
  );

  if (frames.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "absolute -translate-x-1/2 -translate-y-full transition-[filter] duration-200",
        editing
          ? cn("pointer-events-auto touch-none select-none", isDragging ? "cursor-grabbing" : "cursor-grab")
          : "pointer-events-none",
      )}
      style={{
        left: `${placement.x}%`,
        top: `${placement.y}%`,
        zIndex: isDragging ? 40 : 10 + index,
        opacity: clampedOpacity,
      }}
      onPointerDown={editing ? (event) => onStartDrag(ownerKey, placement, event) : undefined}
    >
      {editing && (
        <div className="mb-1.5 flex justify-center">
          <span
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-medium whitespace-nowrap shadow-md backdrop-blur-sm",
              isDragging
                ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
                : "border-[var(--border)] bg-[var(--popover)]/90 text-[var(--foreground)]",
            )}
          >
            {isDragging ? "Release to Save" : "Drag to Move"}
          </span>
        </div>
      )}

      <div className="relative flex items-end justify-center">
        {frames.map(({ key, item, exiting }) => {
          const exitStyle = exiting
            ? motionStyle({
                exitDurationMs: EXIT_DURATIONS[item.transition],
                exitTo: item.transition === "bounce" ? { opacity: 0, scale: 0.9 } : { opacity: 0 },
              })
            : undefined;

          return (
            <img
              key={key}
              src={item.url}
              alt=""
              aria-hidden="true"
              draggable={false}
              className={cn(
                "block w-auto select-none object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)]",
                exiting ? "motion-exit" : ENTER_CLASSES[item.transition],
                editing && "ring-2 ring-[var(--primary)]/50 ring-offset-2 ring-offset-transparent rounded-lg",
              )}
              style={{
                ...exitStyle,
                maxHeight: usesFullBodyLayout
                  ? "calc(min(74vh, 38rem) * var(--game-sprite-scale, 1))"
                  : "calc(min(48vh, 26rem) * var(--game-sprite-scale, 1))",
                maxWidth: usesFullBodyLayout
                  ? "calc(min(44vw, 24rem) * var(--game-sprite-scale, 1))"
                  : "calc(min(46vw, 22rem) * var(--game-sprite-scale, 1))",
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function SpriteOverlay({
  characterIds,
  messages,
  side,
  spriteDisplayModes,
  spriteExpressions,
  spritePlacements,
  editing = false,
  onPlacementChange,
  fullBodyOnly = false,
  spriteScale,
  spriteOpacity,
}: SpriteOverlayProps) {
  const visibleIds = useMemo(() => characterIds.slice(0, 3), [characterIds]);
  const resolvedSpriteDisplayModes = useMemo(
    () => normalizeSpriteDisplayModes(spriteDisplayModes),
    [spriteDisplayModes],
  );
  const usesFullBodyLayout =
    fullBodyOnly ||
    (!hasSpriteDisplayMode(resolvedSpriteDisplayModes, "expressions") &&
      hasSpriteDisplayMode(resolvedSpriteDisplayModes, "full-body"));

  const minScale = usesFullBodyLayout ? 0.75 : 0.5;
  const maxScale = usesFullBodyLayout ? 2.75 : 1.75;
  const clampedScale =
    typeof spriteScale === "number" && Number.isFinite(spriteScale)
      ? Math.min(maxScale, Math.max(minScale, spriteScale))
      : 1;
  const clampedOpacity =
    typeof spriteOpacity === "number" && Number.isFinite(spriteOpacity)
      ? Math.min(1, Math.max(0.15, spriteOpacity))
      : 1;

  const expressionResult = useAgentStore((state) => state.lastResults.get("expression"));
  const appliedResultRef = useRef<AgentResult | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);

  const [expressionState, setExpressionState] = useState<Record<string, SpriteExpressionState>>({});
  const [dragVisual, setDragVisual] = useState<{ ownerKey: string; placement: SpritePlacement } | null>(null);
  const activeDragRef = useRef<ActiveDragState | null>(null);

  // Priority 1: live expression agent result
  useEffect(() => {
    if (fullBodyOnly || !expressionResult || !expressionResult.success) return;
    if (appliedResultRef.current === expressionResult) return;
    if (visibleIds.length === 0) return;

    const rawData = expressionResult.data;
    const rawExpressions =
      rawData && typeof rawData === "object" && Array.isArray((rawData as { expressions?: unknown }).expressions)
        ? ((rawData as { expressions: unknown[] }).expressions as Array<{
            characterId?: unknown;
            expression?: unknown;
            transition?: unknown;
          }>)
        : null;

    appliedResultRef.current = expressionResult;
    if (!rawExpressions || rawExpressions.length === 0) return;

    const updates: Record<string, SpriteExpressionState> = {};
    for (const entry of rawExpressions) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.characterId !== "string" || typeof entry.expression !== "string") continue;
      const trimmedExpression = entry.expression.trim();
      if (!trimmedExpression) continue;
      const ownerKey = findMatchingOwnerKey(entry.characterId, visibleIds);
      if (!ownerKey) continue;
      updates[ownerKey] = {
        expression: trimmedExpression,
        transition: normalizeTransition(entry.transition),
      };
    }

    if (Object.keys(updates).length > 0) {
      setExpressionState((prev) => ({ ...prev, ...updates }));
    }
  }, [expressionResult, fullBodyOnly, visibleIds]);

  // Priority 2: saved spriteExpressions prop (updates with crossfade so swiping updates sprites)
  useEffect(() => {
    if (!spriteExpressions || visibleIds.length === 0) return;

    setExpressionState((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const ownerKey of visibleIds) {
        const saved = getSpriteExpressionForOwnerKey(spriteExpressions, ownerKey);
        if (!saved) continue;
        if (next[ownerKey]?.expression !== saved) {
          next[ownerKey] = { expression: saved, transition: "crossfade" };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [spriteExpressions, visibleIds]);

  // Priority 3: keyword fallback via detectExpression
  useEffect(() => {
    if (fullBodyOnly || visibleIds.length === 0) return;
    if (expressionResult && appliedResultRef.current === expressionResult) return;

    const assistantMessages = messages.filter((message) => message.role === "assistant");
    const recentAssistantMessages = assistantMessages.slice(-5);

    setExpressionState((prev) => {
      let changed = false;
      const next = { ...prev };

      for (const ownerKey of visibleIds) {
        const saved = spriteExpressions ? getSpriteExpressionForOwnerKey(spriteExpressions, ownerKey) : undefined;
        let resolved: string;

        if (saved) {
          resolved = saved;
        } else {
          const charId = getCharacterIdFromSpriteOwnerKey(ownerKey);
          let matchedMessage: { role: string; characterId?: string | null; content: string } | undefined;

          if (charId !== null) {
            for (let index = recentAssistantMessages.length - 1; index >= 0; index -= 1) {
              const candidate = recentAssistantMessages[index];
              if (candidate?.characterId === charId) {
                matchedMessage = candidate;
                break;
              }
            }
            if (!matchedMessage) {
              for (let index = assistantMessages.length - 1; index >= 0; index -= 1) {
                const candidate = assistantMessages[index];
                if (candidate?.characterId === charId) {
                  matchedMessage = candidate;
                  break;
                }
              }
            }
            if (!matchedMessage && visibleIds.length === 1) {
              const lastAssistant = assistantMessages[assistantMessages.length - 1];
              if (lastAssistant && !lastAssistant.characterId) {
                matchedMessage = lastAssistant;
              }
            }
          }

          resolved = matchedMessage ? detectExpression(matchedMessage.content) : "neutral";
        }

        if (next[ownerKey]?.expression !== resolved) {
          next[ownerKey] = { expression: resolved, transition: "crossfade" };
          changed = true;
        }
      }

      return changed ? next : prev;
    });
  }, [expressionResult, fullBodyOnly, messages, spriteExpressions, visibleIds]);

  // Clear drag state if editing turns off
  useEffect(() => {
    if (!editing && activeDragRef.current) {
      activeDragRef.current = null;
      setDragVisual(null);
    }
  }, [editing]);

  // Window drag listeners while dragging a sprite
  useEffect(() => {
    if (!dragVisual) return;

    const handlePointerMove = (event: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      const dxPercent = ((event.clientX - drag.startClientX) / rect.width) * 100;
      const dyPercent = ((event.clientY - drag.startClientY) / rect.height) * 100;
      const nextPlacement = clampSpritePlacement({
        x: drag.startPlacement.x + dxPercent,
        y: drag.startPlacement.y + dyPercent,
      });

      drag.currentPlacement = nextPlacement;
      setDragVisual({ ownerKey: drag.ownerKey, placement: nextPlacement });
    };

    const finishDrag = (event: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { ownerKey, currentPlacement } = drag;
      activeDragRef.current = null;
      setDragVisual(null);
      onPlacementChange?.(ownerKey, currentPlacement);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
    };
  }, [dragVisual, onPlacementChange]);

  const handleStartDrag = (ownerKey: string, placement: SpritePlacement, event: ReactPointerEvent<HTMLDivElement>) => {
    if (!editing) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    activeDragRef.current = {
      ownerKey,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPlacement: placement,
      currentPlacement: placement,
    };
    setDragVisual({ ownerKey, placement });
  };

  if (visibleIds.length === 0) {
    return null;
  }

  return (
    <div
      ref={stageRef}
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", fullBodyOnly ? "z-[5]" : "z-[15]")}
      style={{ "--game-sprite-scale": String(clampedScale) } as CSSProperties}
    >
      {visibleIds.map((ownerKey, index) => {
        const basePlacement = spritePlacements?.[ownerKey] ?? getDefaultSpritePlacement(index, visibleIds.length, side);
        const isDragging = dragVisual?.ownerKey === ownerKey;
        const placement = isDragging && dragVisual ? dragVisual.placement : basePlacement;
        const current = expressionState[ownerKey];
        const savedFallback = spriteExpressions
          ? getSpriteExpressionForOwnerKey(spriteExpressions, ownerKey)
          : undefined;
        const expression = current?.expression ?? savedFallback ?? "neutral";
        const transition = current?.transition ?? "crossfade";

        return (
          <CharacterSprite
            key={ownerKey}
            ownerKey={ownerKey}
            expression={expression}
            transition={transition}
            placement={placement}
            index={index}
            editing={editing}
            isDragging={isDragging}
            fullBodyOnly={fullBodyOnly}
            resolvedSpriteDisplayModes={resolvedSpriteDisplayModes}
            usesFullBodyLayout={usesFullBodyLayout}
            clampedOpacity={clampedOpacity}
            onStartDrag={handleStartDrag}
          />
        );
      })}

      {editing && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-[30] -translate-x-1/2">
          <div className="rounded-full border border-[var(--border)] bg-[var(--popover)]/95 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] shadow-lg backdrop-blur-md">
            Drag sprites to reposition them. Changes save automatically.
          </div>
        </div>
      )}
    </div>
  );
}
