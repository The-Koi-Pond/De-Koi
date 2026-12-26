import { useQueries } from "@tanstack/react-query";
import { Image, Move, RotateCcw } from "lucide-react";
import { useEffect, useMemo } from "react";
import { spriteApi } from "../../../../../../shared/api/image-generation-api";
import { AvatarImage } from "../../../../../../shared/components/ui/AvatarImage";
import { parseCharacterDisplayData } from "../../../../../../shared/lib/character-display";
import { cn, type AvatarCrop } from "../../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { PersonaAvatarImage } from "../../../../../catalog/personas/index";
import { spriteKeys, type SpriteInfo } from "../../../../../catalog/sprites/index";
import {
  DEFAULT_SPRITE_DISPLAY_MODES,
  normalizeSpriteDisplayModes,
  type SpriteDisplayMode,
} from "../../../../../runtime/visuals/sprite-display-modes";
import {
  getCharacterIdFromSpriteOwnerKey,
  getSpriteOwnerKind,
  makeSpriteOwnerKey,
} from "../../../../../runtime/visuals/sprite-owner-keys";
import { normalizeSpritePlacements } from "../../../../../runtime/visuals/sprite-placement";
import type { DrawerCharacter } from "../../lib/chat-settings-character-search";
import { metadataNumber, metadataStringArray } from "../../lib/chat-settings-metadata";
import { SpriteRangeSlider } from "../settings/ChatSettingsSections";
import { SpriteDisplayModeToggle, SpriteToggleButton } from "../settings/SpriteDisplayControls";
import { ToggleRow } from "./ToggleRow";

interface ActivePersonaSummary {
  id: string;
  name?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
}

interface ExpressionSpritesCardProps {
  metadata: Record<string, unknown>;
  chatCharacters: DrawerCharacter[];
  charactersLoading: boolean;
  activePersona: ActivePersonaSummary | null;
  spriteArrangeMode: boolean;
  onToggleSpriteArrange?: () => void;
  onResetSpritePlacements?: () => void;
  onSpriteSideChange?: (side: "left" | "right") => void;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
  onCloseDrawer: () => void;
}

interface SpriteSubject {
  id: string;
  kind: "character" | "persona";
  ownerKey: string;
  name: string;
  character?: DrawerCharacter;
  persona?: ActivePersonaSummary;
}

export function ExpressionSpritesCard({
  metadata,
  chatCharacters,
  charactersLoading,
  activePersona,
  spriteArrangeMode,
  onToggleSpriteArrange,
  onResetSpritePlacements,
  onSpriteSideChange,
  onMetadataPatch,
  onCloseDrawer,
}: ExpressionSpritesCardProps) {
  const roleplaySpriteScale = useUIStore((state) => state.roleplaySpriteScale);
  const spriteCharacterIds = useMemo(
    () => metadataStringArray(metadata.spriteCharacterIds),
    [metadata.spriteCharacterIds],
  );
  const spritePlacements = useMemo(
    () => normalizeSpritePlacements(metadata.spritePlacements),
    [metadata.spritePlacements],
  );
  const spriteDisplayModes = useMemo(
    () => normalizeSpriteDisplayModes(metadata.spriteDisplayModes),
    [metadata.spriteDisplayModes],
  );
  const expressionAvatarsEnabled = metadata.expressionAvatarsEnabled === true;
  const spritePosition: "left" | "right" = metadata.spritePosition === "left" ? "left" : "right";
  const spriteScalePercent = Math.round(metadataNumber(metadata.spriteScale, roleplaySpriteScale / 100) * 100);
  const spriteOpacityPercent = Math.round(metadataNumber(metadata.spriteOpacity, 1) * 100);

  const activePersonaOwnerKey = activePersona ? makeSpriteOwnerKey("persona", activePersona.id) : null;

  useEffect(() => {
    const staleIds = spriteCharacterIds.filter(
      (key) => getSpriteOwnerKind(key) === "persona" && key !== activePersonaOwnerKey,
    );
    const stalePlacementKeys = Object.keys(spritePlacements).filter(
      (key) => getSpriteOwnerKind(key) === "persona" && key !== activePersonaOwnerKey,
    );
    if (staleIds.length === 0 && stalePlacementKeys.length === 0) return;

    const patch: Record<string, unknown> = {};
    if (staleIds.length > 0) {
      patch.spriteCharacterIds = spriteCharacterIds.filter(
        (key) => !(getSpriteOwnerKind(key) === "persona" && key !== activePersonaOwnerKey),
      );
    }
    if (stalePlacementKeys.length > 0) {
      const nextPlacements: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(spritePlacements)) {
        if (!(getSpriteOwnerKind(key) === "persona" && key !== activePersonaOwnerKey)) {
          nextPlacements[key] = value;
        }
      }
      patch.spritePlacements = nextPlacements;
    }
    onMetadataPatch(patch);
  }, [activePersonaOwnerKey, onMetadataPatch, spriteCharacterIds, spritePlacements]);

  const subjects = useMemo<SpriteSubject[]>(() => {
    const list: SpriteSubject[] = chatCharacters.map((character) => {
      const display = parseCharacterDisplayData({ data: character.data, comment: character.comment });
      return {
        id: character.id,
        kind: "character",
        ownerKey: makeSpriteOwnerKey("character", character.id),
        name: display.name || "Character",
        character,
      };
    });
    if (activePersona) {
      list.push({
        id: activePersona.id,
        kind: "persona",
        ownerKey: makeSpriteOwnerKey("persona", activePersona.id),
        name: activePersona.name || "Persona",
        persona: activePersona,
      });
    }
    return list;
  }, [activePersona, chatCharacters]);

  const spriteQueries = useQueries({
    queries: subjects.map((subject) => ({
      queryKey: spriteKeys.list(subject.id, subject.kind),
      queryFn: () => spriteApi.list(subject.id, { ownerType: subject.kind }) as Promise<SpriteInfo[]>,
      staleTime: 5 * 60_000,
    })),
  });

  const checkingSprites = spriteQueries.some((query) => query.isLoading);

  const subjectsWithSprites = useMemo(() => {
    const items: Array<{ subject: SpriteSubject; sprites: SpriteInfo[] }> = [];
    subjects.forEach((subject, index) => {
      const sprites = spriteQueries[index]?.data ?? [];
      if (sprites.length > 0) {
        items.push({ subject, sprites });
      }
    });
    return items;
  }, [spriteQueries, subjects]);

  const isSubjectEnabled = (subject: SpriteSubject): boolean => {
    if (subject.kind === "persona") {
      return spriteCharacterIds.includes(subject.ownerKey);
    }
    return spriteCharacterIds.some(
      (key) => key === subject.ownerKey || key === subject.id || getCharacterIdFromSpriteOwnerKey(key) === subject.id,
    );
  };

  const handleToggleSpriteDisplayMode = (mode: SpriteDisplayMode) => {
    const next = spriteDisplayModes.includes(mode)
      ? spriteDisplayModes.filter((m) => m !== mode)
      : [...spriteDisplayModes, mode];
    onMetadataPatch({
      spriteDisplayModes: next.length > 0 ? next : [...DEFAULT_SPRITE_DISPLAY_MODES],
    });
  };

  const handleToggleSubject = (subject: SpriteSubject) => {
    const enabled = isSubjectEnabled(subject);
    if (enabled) {
      const matchesSubject = (key: string) =>
        subject.kind === "persona"
          ? key === subject.ownerKey
          : key === subject.ownerKey || key === subject.id || getCharacterIdFromSpriteOwnerKey(key) === subject.id;

      const nextIds = spriteCharacterIds.filter((key) => !matchesSubject(key));
      const nextPlacements: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(spritePlacements)) {
        if (!matchesSubject(key)) nextPlacements[key] = value;
      }
      onMetadataPatch({ spriteCharacterIds: nextIds, spritePlacements: nextPlacements });
      return;
    }

    if (spriteCharacterIds.length >= 3) return;
    onMetadataPatch({ spriteCharacterIds: [...spriteCharacterIds, subject.ownerKey] });
  };

  const hasCustomSpritePlacements = Object.keys(spritePlacements).length > 0;

  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
        <Image size="0.8125rem" className="text-[var(--primary)]" />
        <span>Expression Engine Sprites</span>
      </div>

      <SpriteDisplayModeToggle modes={spriteDisplayModes} onToggle={handleToggleSpriteDisplayMode} />

      <ToggleRow
        label="Expression Avatars"
        description="Swap message avatars to match the active expression sprite."
        checked={expressionAvatarsEnabled}
        onToggle={() => onMetadataPatch({ expressionAvatarsEnabled: !expressionAvatarsEnabled })}
        className="bg-[var(--background)]/75 ring-1 ring-[var(--border)]"
      />

      {subjects.length === 0 ? (
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">
          Add a character or persona to configure sprites.
        </p>
      ) : charactersLoading ? (
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">Loading characters...</p>
      ) : checkingSprites && subjectsWithSprites.length === 0 ? (
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">Checking available sprites...</p>
      ) : subjectsWithSprites.length === 0 ? (
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">
          No characters or personas in this chat have sprites yet.
        </p>
      ) : (
        <div className="space-y-1.5">
          {subjectsWithSprites.map(({ subject, sprites }) => {
            const active = isSubjectEnabled(subject);
            const disabled = !active && spriteCharacterIds.length >= 3;
            return (
              <div
                key={subject.ownerKey}
                className="flex items-center gap-2 rounded-lg bg-[var(--background)]/75 px-2.5 py-1.5 ring-1 ring-[var(--border)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    onCloseDrawer();
                    if (subject.kind === "character") {
                      useUIStore.getState().openCharacterDetail(subject.id);
                    } else {
                      useUIStore.getState().openPersonaDetail(subject.id);
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {subject.persona ? (
                    <PersonaAvatarImage
                      persona={subject.persona}
                      thumbnailSize={64}
                      className="h-6 w-6 shrink-0 rounded-full object-cover"
                    />
                  ) : subject.character?.avatarPath ||
                    subject.character?.avatarFilePath ||
                    subject.character?.avatarFilename ? (
                    <AvatarImage
                      src={subject.character.avatarPath}
                      avatarFilePath={subject.character.avatarFilePath}
                      avatarFilename={subject.character.avatarFilename}
                      alt={subject.name}
                      crop={(subject.character as { avatarCrop?: AvatarCrop }).avatarCrop}
                      thumbnailSize={64}
                      className="h-6 w-6 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[0.625rem] font-bold">
                      {(subject.name[0] ?? "?").toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[0.6875rem] font-medium text-[var(--foreground)]">
                      {subject.name}
                    </span>
                    <span className="block text-[0.5625rem] text-[var(--muted-foreground)]">
                      {sprites.length} {sprites.length === 1 ? "sprite" : "sprites"}
                    </span>
                  </div>
                </button>
                <SpriteToggleButton active={active} disabled={disabled} onToggle={() => handleToggleSubject(subject)} />
              </div>
            );
          })}
        </div>
      )}

      {spriteCharacterIds.length > 0 && (
        <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.6875rem] font-medium text-[var(--foreground)]">Sprite Layout</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onToggleSpriteArrange?.()}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[0.625rem] font-medium ring-1 transition-colors",
                  spriteArrangeMode
                    ? "bg-[var(--primary)] text-[var(--primary-foreground)] ring-[var(--primary)]"
                    : "bg-[var(--background)] text-[var(--foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
                )}
              >
                <Move size="0.625rem" />
                {spriteArrangeMode ? "Done" : "Arrange"}
              </button>
              <button
                type="button"
                disabled={!hasCustomSpritePlacements}
                onClick={() => {
                  if (onResetSpritePlacements) onResetSpritePlacements();
                  else onMetadataPatch({ spritePlacements: {} });
                }}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw size="0.625rem" />
                Reset
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[0.625rem] text-[var(--muted-foreground)]">Default Side</span>
            <div className="grid grid-cols-2 overflow-hidden rounded-md ring-1 ring-[var(--border)]">
              {(["left", "right"] as const).map((side, index) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => {
                    if (onSpriteSideChange) onSpriteSideChange(side);
                    else onMetadataPatch({ spritePosition: side });
                  }}
                  className={cn(
                    "px-2.5 py-1 text-[0.625rem] font-medium capitalize transition-colors",
                    index > 0 && "border-l border-[var(--border)]",
                    spritePosition === side
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "bg-[var(--background)] text-[var(--muted-foreground)] hover:bg-[var(--accent)]",
                  )}
                >
                  {side}
                </button>
              ))}
            </div>
          </div>

          <SpriteRangeSlider
            label="Size"
            value={Math.max(50, Math.min(175, spriteScalePercent))}
            min={50}
            max={175}
            step={5}
            suffix="%"
            onChange={(val) => onMetadataPatch({ spriteScale: val / 100 })}
          />

          <SpriteRangeSlider
            label="Opacity"
            value={Math.max(15, Math.min(100, spriteOpacityPercent))}
            min={15}
            max={100}
            step={5}
            suffix="%"
            onChange={(val) => onMetadataPatch({ spriteOpacity: val / 100 })}
          />
        </div>
      )}
    </div>
  );
}
