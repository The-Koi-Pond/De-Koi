import { Brain, Eye, Maximize2, Shirt, Smile, X } from "lucide-react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import type {
  TrackerPanelSide,
  TrackerPanelSizeProfile,
  TrackerThoughtBubbleDisplay,
} from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { useSprites, type SpriteInfo } from "../../../catalog/sprites/index";
import { addPresentCharacterStat, updatePresentCharacterCustomField } from "../../world-state/index";
import { CharacterTrackerAvatar } from "./CharacterTrackerAvatar";
import {
  COMPACT_CHARACTER_MOOD_EDIT_CLASS,
  COMPACT_CHARACTER_MOOD_STATIC_CLASS,
  CompactCharacterField,
} from "./CharacterTrackerField";
import { InlineThoughtBubble } from "./CharacterThoughtBubbles";
import { FeaturedCharacterTrackerCard } from "./FeaturedCharacterTrackerCard";
import { getCharacterAmbienceStyle } from "./tracker-character-profile-style";
import type { TrackerProfileColors } from "./tracker-profile-colors";
import {
  FittedText,
  InlineAddRow,
  InlineEdit,
  TrackerProfileDisplayWash,
  TrackerProfileEdgeHighlight,
} from "./tracker-data-sidebar.controls";
import { StatList } from "./tracker-data-sidebar.stats";
import { visibleText } from "./tracker-display.helpers";
import { getCharacterExpressionHint, isSpriteLookupCharacterId, resolveSpriteUrl } from "./tracker-sprite.helpers";

interface CharacterTrackerCardProps {
  character: PresentCharacter;
  featured?: boolean;
  dense?: boolean;
  onUpdate?: (character: PresentCharacter) => void;
  onRemove?: () => void;
  onUploadAvatar?: () => void;
  onToggleFeatured?: () => void;
  spriteCharacterId?: string | null;
  spriteExpression?: string;
  expressionSpritesEnabled: boolean;
  characterPicture?: string | null;
  profileColors?: TrackerProfileColors | null;
  trackerPanelSide: TrackerPanelSide;
  sizeProfile: TrackerPanelSizeProfile;
  thoughtBubbleDisplay: TrackerThoughtBubbleDisplay;
  dockedThoughtsAlwaysVisible: boolean;
  addMode?: boolean;
  deleteMode?: boolean;
}

function addCompactCustomField(character: PresentCharacter): PresentCharacter {
  const existing = character.customFields ?? {};
  let suffix = 1;
  let key = "Field";
  while (Object.prototype.hasOwnProperty.call(existing, key)) {
    suffix += 1;
    key = `Field ${suffix}`;
  }
  return {
    ...character,
    customFields: {
      ...existing,
      [key]: "",
    },
  };
}

function CompactCharacterNameplate({
  character,
  onUpdate,
  onRemove,
  deleteMode,
}: {
  character: PresentCharacter;
  onUpdate?: (character: PresentCharacter) => void;
  onRemove?: () => void;
  deleteMode: boolean;
}) {
  const removeLabel = `Remove ${visibleText(character.name, "character")}`;

  return (
    <div className="tracker-compact-character-nameplate">
      <div aria-hidden="true" className="tracker-compact-character-nameplate-gleam" />
      <div className="relative z-[1] flex min-w-0 flex-1 items-center gap-0.5">
        {onUpdate ? (
          <InlineEdit
            value={character.name}
            onSave={(name) => onUpdate({ ...character, name: name || "Character" })}
            placeholder="Character"
            title={visibleText(character.name, "Character")}
            fitPreview
            showEditHint={false}
            className="tracker-compact-character-name-edit"
          />
        ) : (
          <FittedText className="tracker-compact-character-name-preview w-full" align="left">
            {visibleText(character.name, "Character")}
          </FittedText>
        )}
        {deleteMode && onRemove && (
          <button
            type="button"
            onClick={onRemove}
            title={removeLabel}
            aria-label={removeLabel}
            className="tracker-compact-character-remove-button shrink-0"
          >
            <X size="0.625rem" />
          </button>
        )}
      </div>
    </div>
  );
}

function CompactThoughtBubble({
  thoughts,
  onSave,
}: {
  thoughts: string | null | undefined;
  onSave?: (value: string) => void;
}) {
  if (!thoughts?.trim() && !onSave) return null;

  return (
    <div className="relative z-[2] min-w-0">
      {thoughts?.trim() ? (
        <InlineThoughtBubble thoughts={thoughts} onSave={onSave} variant="default" tailSide="left" />
      ) : (
        <CompactCharacterField
          icon={<Brain size="0.5625rem" />}
          label="Thoughts"
          value={thoughts}
          onSave={onSave}
          placeholder="Thoughts"
          tone="thoughts"
        />
      )}
    </div>
  );
}

export function CharacterTrackerCard(props: CharacterTrackerCardProps) {
  const {
    character,
    featured = false,
    dense = false,
    onUpdate,
    onRemove,
    onUploadAvatar,
    onToggleFeatured,
    spriteCharacterId,
    spriteExpression,
    expressionSpritesEnabled,
    characterPicture,
    profileColors,
    trackerPanelSide,
    sizeProfile,
    thoughtBubbleDisplay,
    dockedThoughtsAlwaysVisible,
    addMode = false,
    deleteMode = false,
  } = props;

  const resolvedSpriteCharacterId =
    !featured && expressionSpritesEnabled && isSpriteLookupCharacterId(spriteCharacterId)
      ? (spriteCharacterId ?? null)
      : null;
  const expression =
    !featured && expressionSpritesEnabled ? getCharacterExpressionHint(character, spriteExpression) : null;
  const { data: sprites } = useSprites(resolvedSpriteCharacterId);

  if (featured) {
    return (
      <FeaturedCharacterTrackerCard
        character={character}
        onUpdate={onUpdate}
        onRemove={onRemove}
        onUploadAvatar={onUploadAvatar}
        onToggleFeatured={onToggleFeatured}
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
  }

  const spriteUrl = expression ? resolveSpriteUrl(sprites as SpriteInfo[] | undefined, expression) : null;
  const avatarMedia = spriteUrl ?? characterPicture ?? character.avatarPath ?? null;
  const avatarSize = dense
    ? "w-[clamp(2.25rem,27cqw,2.875rem)] h-[clamp(2.25rem,27cqw,2.875rem)]"
    : "w-[clamp(2.9rem,33cqw,3.55rem)] h-[clamp(2.9rem,33cqw,3.55rem)]";
  const customFieldEntries = Object.entries(character.customFields ?? {});
  const stats = character.stats ?? [];

  return (
    <div
      className="tracker-compact-character-card flex flex-col"
      style={getCharacterAmbienceStyle(character, profileColors)}
    >
      <div aria-hidden="true" className="tracker-compact-character-tone-overlay" />
      <div aria-hidden="true" className="tracker-compact-character-texture" />
      <div aria-hidden="true" className="tracker-compact-character-body-material" />
      <div aria-hidden="true" className="tracker-compact-character-avatar-corner-shade" />
      <TrackerProfileDisplayWash />
      <TrackerProfileEdgeHighlight />

      {onToggleFeatured && (
        <button
          type="button"
          onClick={onToggleFeatured}
          title="Feature character card"
          aria-label="Feature character card"
          aria-pressed={false}
          className="tracker-compact-character-feature-button"
        >
          <Maximize2 size="0.625rem" />
        </button>
      )}

      <CompactCharacterNameplate
        character={character}
        onUpdate={onUpdate}
        onRemove={onRemove}
        deleteMode={deleteMode}
      />

      <div
        aria-hidden="true"
        className={cn(
          "tracker-compact-character-avatar-socket",
          dense ? "tracker-compact-character-avatar-socket--dense" : "tracker-compact-character-avatar-socket--regular",
        )}
      />

      <div className="relative z-[5] flex items-start gap-1.5 px-1 pb-1 pt-1">
        <div className="mt-[-0.5rem] shrink-0 pl-0.5">
          <CharacterTrackerAvatar
            character={character}
            avatarMedia={avatarMedia}
            avatarSize={avatarSize}
            onUploadAvatar={onUploadAvatar}
          />
        </div>

        <div className="relative min-w-0 flex-1 pt-0.5">
          {character.thoughts?.trim() || (addMode && onUpdate) ? (
            <CompactThoughtBubble
              thoughts={character.thoughts}
              onSave={onUpdate ? (thoughts) => onUpdate({ ...character, thoughts: thoughts || null }) : undefined}
            />
          ) : (
            <div className="tracker-compact-character-header-filler relative overflow-hidden rounded">
              <div aria-hidden="true" className="tracker-compact-character-header-void-texture" />
            </div>
          )}
        </div>
      </div>

      <div className="relative z-[1] grid gap-0.5 px-0.5">
        <CompactCharacterField
          icon={<Smile size="0.5625rem" />}
          label="Mood"
          value={character.mood}
          onSave={onUpdate ? (mood) => onUpdate({ ...character, mood }) : undefined}
          placeholder="Mood"
          tone="mood"
          editClassName={COMPACT_CHARACTER_MOOD_EDIT_CLASS}
          staticClassName={COMPACT_CHARACTER_MOOD_STATIC_CLASS}
        />
        <CompactCharacterField
          icon={<Eye size="0.5625rem" />}
          label="Look"
          value={character.appearance}
          onSave={onUpdate ? (appearance) => onUpdate({ ...character, appearance: appearance || null }) : undefined}
          placeholder="Look"
          tone="appearance"
        />
        <CompactCharacterField
          icon={<Shirt size="0.5625rem" />}
          label="Outfit"
          value={character.outfit}
          onSave={onUpdate ? (outfit) => onUpdate({ ...character, outfit: outfit || null }) : undefined}
          placeholder="Outfit"
          tone="outfit"
        />
      </div>

      {(stats.length > 0 || (addMode && onUpdate)) && (
        <div className="tracker-compact-character-stat-block">
          <StatList
            stats={stats}
            onChange={onUpdate ? (nextStats) => onUpdate({ ...character, stats: nextStats }) : undefined}
            onAdd={onUpdate ? () => onUpdate(addPresentCharacterStat(character)) : undefined}
            density="compact"
            visualTone="plain"
            addMode={addMode}
            deleteMode={deleteMode}
          />
        </div>
      )}

      {(customFieldEntries.length > 0 || (addMode && onUpdate)) && (
        <div className="tracker-compact-character-custom-field-list">
          {customFieldEntries.map(([fieldName, fieldValue]) => (
            <div key={fieldName} className="tracker-compact-character-custom-field-row">
              {onUpdate ? (
                <InlineEdit
                  value={fieldName}
                  onSave={(nextName) => {
                    const updated = updatePresentCharacterCustomField(character, fieldName, nextName, fieldValue);
                    if (updated) onUpdate(updated);
                  }}
                  placeholder="Field"
                  title={fieldName}
                  showEditHint={false}
                  className="w-full min-w-0 px-0.5 py-0 font-semibold text-[color:var(--tracker-profile-muted-text,var(--muted-foreground))]"
                />
              ) : (
                <span className="truncate font-semibold text-[color:var(--tracker-profile-muted-text,var(--muted-foreground))]">
                  {fieldName}
                </span>
              )}
              <div className="flex min-w-0 items-center gap-0.5">
                {onUpdate ? (
                  <InlineEdit
                    value={fieldValue}
                    onSave={(nextValue) => {
                      const updated = updatePresentCharacterCustomField(character, fieldName, fieldName, nextValue);
                      if (updated) onUpdate(updated);
                    }}
                    placeholder="Value"
                    title={visibleText(fieldValue, "Value")}
                    showEditHint={false}
                    className="w-full min-w-0 px-0.5 py-0 text-[color:var(--tracker-profile-text,var(--foreground))]"
                  />
                ) : (
                  <span className="min-w-0 truncate text-[color:var(--tracker-profile-text,var(--foreground))]">
                    {visibleText(fieldValue, "")}
                  </span>
                )}
                {deleteMode && onUpdate && (
                  <button
                    type="button"
                    onClick={() => {
                      const updated = updatePresentCharacterCustomField(character, fieldName, "", fieldValue);
                      if (updated) onUpdate(updated);
                    }}
                    title={`Remove ${fieldName}`}
                    aria-label={`Remove ${fieldName}`}
                    className="tracker-compact-character-remove-button shrink-0"
                  >
                    <X size="0.5625rem" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {addMode && onUpdate && (
            <div className="pt-0.5">
              <InlineAddRow label="Add field" onClick={() => onUpdate(addCompactCustomField(character))} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
