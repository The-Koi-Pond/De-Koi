import type { ReactNode } from "react";
import { Users } from "lucide-react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import type {
  TrackerPanelSide,
  TrackerPanelSizeProfile,
  TrackerThoughtBubbleDisplay,
} from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { CharacterTrackerCard } from "./CharacterTrackerCard";
import { getCharacterFeatureKey } from "./tracker-character.helpers";
import type { TrackerProfileColors } from "./tracker-profile-colors";
import { AddRowButton, EmptySection, InlineAddRow, SectionHeader } from "./tracker-data-sidebar.controls";
import { getSpriteExpressionForCharacter } from "./tracker-sprite.helpers";

export function CharacterTrackerPanel({
  characters,
  featuredCharacterCards,
  onToggleFeaturedCharacter,
  onUpdateCharacter,
  onRemoveCharacter,
  onAddCharacter,
  onUploadAvatar,
  resolveSpriteCharacterId,
  pictureById,
  profileColorsById,
  spriteExpressions,
  expressionSpritesEnabled,
  trackerPanelSide,
  sizeProfile,
  thoughtBubbleDisplay,
  dockedThoughtsAlwaysVisible,
  addMode = false,
  deleteMode = false,
  action,
  collapsed = false,
  onToggleCollapsed,
}: {
  characters: PresentCharacter[];
  featuredCharacterCards: ReadonlySet<string>;
  onToggleFeaturedCharacter: (featureKey: string) => void;
  onUpdateCharacter?: (index: number, character: PresentCharacter) => void;
  onRemoveCharacter?: (index: number) => void;
  onAddCharacter?: () => void;
  onUploadAvatar?: (index: number) => void;
  resolveSpriteCharacterId: (character: PresentCharacter) => string | null;
  pictureById: ReadonlyMap<string, string>;
  profileColorsById: ReadonlyMap<string, TrackerProfileColors>;
  spriteExpressions: Record<string, string>;
  expressionSpritesEnabled: boolean;
  trackerPanelSide: TrackerPanelSide;
  sizeProfile: TrackerPanelSizeProfile;
  thoughtBubbleDisplay: TrackerThoughtBubbleDisplay;
  dockedThoughtsAlwaysVisible: boolean;
  addMode?: boolean;
  deleteMode?: boolean;
  action?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const entries = characters.map((character, index) => {
    const featureKey = getCharacterFeatureKey(character, index);
    return {
      character,
      index,
      featureKey,
      featured: featuredCharacterCards.has(featureKey),
    };
  });

  const featuredEntries = entries.filter((entry) => entry.featured);
  const compactEntries = entries.filter((entry) => !entry.featured);
  const showExpandedGhostCard = sizeProfile === "expanded" && compactEntries.length === 1;
  const compactDense = compactEntries.length >= 2;
  const addAction =
    addMode && onAddCharacter ? <AddRowButton label="Add character" onClick={onAddCharacter} /> : undefined;

  const renderCard = (entry: (typeof entries)[number], dense: boolean) => {
    const spriteCharacterId = resolveSpriteCharacterId(entry.character);
    const spriteExpression = getSpriteExpressionForCharacter(spriteExpressions, entry.character, spriteCharacterId);
    const characterPicture = spriteCharacterId ? (pictureById.get(spriteCharacterId) ?? null) : null;
    const profileColors = spriteCharacterId ? (profileColorsById.get(spriteCharacterId) ?? null) : null;

    return (
      <CharacterTrackerCard
        key={entry.featureKey}
        character={entry.character}
        featured={entry.featured}
        dense={dense}
        onUpdate={onUpdateCharacter ? (next) => onUpdateCharacter(entry.index, next) : undefined}
        onRemove={onRemoveCharacter ? () => onRemoveCharacter(entry.index) : undefined}
        onUploadAvatar={onUploadAvatar ? () => onUploadAvatar(entry.index) : undefined}
        onToggleFeatured={() => onToggleFeaturedCharacter(entry.featureKey)}
        spriteCharacterId={spriteCharacterId}
        spriteExpression={spriteExpression}
        expressionSpritesEnabled={expressionSpritesEnabled}
        characterPicture={characterPicture}
        profileColors={profileColors}
        trackerPanelSide={trackerPanelSide}
        sizeProfile={sizeProfile}
        thoughtBubbleDisplay={thoughtBubbleDisplay}
        dockedThoughtsAlwaysVisible={dockedThoughtsAlwaysVisible}
        addMode={addMode}
        deleteMode={deleteMode}
      />
    );
  };

  return (
    <div className="relative border-b border-[var(--border)]">
      <SectionHeader
        icon={<Users size="0.6875rem" />}
        title="Present Characters"
        badge={characters.length > 0 ? characters.length : undefined}
        action={action}
        addAction={addAction}
        collapsed={collapsed}
        onToggle={onToggleCollapsed}
      />

      {!collapsed && (
        <div className="space-y-1.5 px-1 py-1">
          {characters.length === 0 ? (
            addMode && onAddCharacter ? (
              <InlineAddRow label="Add character" onClick={onAddCharacter} />
            ) : (
              <EmptySection text="No characters present." />
            )
          ) : (
            <>
              {featuredEntries.length > 0 && (
                <div className="space-y-1.5">{featuredEntries.map((entry) => renderCard(entry, false))}</div>
              )}

              {compactEntries.length > 0 && (
                <div
                  className={cn(
                    "grid grid-cols-1 gap-1",
                    (compactEntries.length > 1 || showExpandedGhostCard) && "@min-[220px]:grid-cols-2",
                    compactEntries.length >= 3 && "@min-[420px]:grid-cols-3",
                  )}
                >
                  {compactEntries.map((entry) => renderCard(entry, compactDense))}
                  {showExpandedGhostCard && (
                    <div
                      aria-hidden="true"
                      className="hidden min-h-[6rem] rounded-md border border-dashed border-[var(--border)]/45 bg-[var(--card)]/18 @min-[220px]:block"
                    />
                  )}
                </div>
              )}

              {addMode && onAddCharacter && <InlineAddRow label="Add character" onClick={onAddCharacter} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}
