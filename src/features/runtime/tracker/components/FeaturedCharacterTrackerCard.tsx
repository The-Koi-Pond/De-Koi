import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import type {
  TrackerPanelSide,
  TrackerPanelSizeProfile,
  TrackerThoughtBubbleDisplay,
} from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { updatePresentCharacterCustomField } from "../../world-state/index";
import {
  getOppositeTrackerProfileSide,
  getTrackerProfilePortraitSide,
  TRACKER_PROFILE_DETAILS_SEAM_BORDER_CLASS_BY_SIDE,
  TRACKER_PROFILE_GRID_CLASS,
  TRACKER_PROFILE_GRID_CLASS_BY_PORTRAIT_SIDE,
  TRACKER_PROFILE_ORDER_CLASS_BY_SIDE,
} from "../lib/tracker-profile-layout";
import { ExternalThoughtBubble, InlineThoughtBubble } from "./CharacterThoughtBubbles";
import { FeaturedFieldList, FeaturedStatGrid } from "./FeaturedCharacterFields";
import { FeaturedCharacterNameplate } from "./FeaturedCharacterNameplate";
import { FeaturedCharacterPortrait } from "./FeaturedCharacterPortrait";
import {
  FEATURED_CHARACTER_PORTRAIT_ROOMY_STAGE_REM,
  TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_MAX_CLASS,
} from "./tracker-data-sidebar.constants";
import { getCharacterAmbienceStyle } from "./tracker-character-profile-style";
import type { TrackerProfileColors } from "./tracker-profile-colors";
import { trackerStatStackHeight } from "./tracker-stat-layout";
import {
  InlineAddRow,
  InlineEdit,
  TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS,
  TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS,
  TRACKER_PROFILE_CARD_FRAME_CLASS,
  TRACKER_PROFILE_SURFACE_TEXTURE_CLASS,
  TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS,
  TrackerProfileDisplayWash,
  TrackerProfileEdgeHighlight,
} from "./tracker-data-sidebar.controls";
import { TRACKER_PROFILE_NAMEPLATE_HEADER_BUTTON_CLASS } from "./TrackerProfileNameplate";
import { visibleText } from "./tracker-display.helpers";

interface FeaturedCharacterTrackerCardProps {
  character: PresentCharacter;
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

function addCustomFieldEntry(character: PresentCharacter): PresentCharacter {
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

export function FeaturedCharacterTrackerCard({
  character,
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
}: FeaturedCharacterTrackerCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const thoughtButtonRef = useRef<HTMLButtonElement>(null);
  const thoughtBubbleRef = useRef<HTMLDivElement>(null);
  const [thoughtsOpen, setThoughtsOpen] = useState(false);

  const isFloatingThoughts = thoughtBubbleDisplay === "floating";
  const alwaysShowInlineThoughts = !isFloatingThoughts && dockedThoughtsAlwaysVisible;
  const hasThoughtsText = Boolean(character.thoughts?.trim());
  const hasThoughtsControl = !alwaysShowInlineThoughts && (hasThoughtsText || Boolean(onUpdate));
  const showInlineThoughts = !isFloatingThoughts && (alwaysShowInlineThoughts ? hasThoughtsText : thoughtsOpen);
  const showFloatingThoughts = isFloatingThoughts && thoughtsOpen;

  useEffect(() => {
    setThoughtsOpen(false);
  }, [thoughtBubbleDisplay, dockedThoughtsAlwaysVisible]);

  useEffect(() => {
    if (!showFloatingThoughts) return;

    const isInsideBubbleOrCard = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (cardRef.current?.contains(target)) return true;
      if (thoughtBubbleRef.current?.contains(target)) return true;
      if (target instanceof Element && target.closest('[data-component="ExternalThoughtBubble"]')) return true;
      return false;
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!isInsideBubbleOrCard(event.target)) {
        setThoughtsOpen(false);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isInsideBubbleOrCard(event.target)) {
        setThoughtsOpen(false);
      }
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget && !isInsideBubbleOrCard(event.relatedTarget)) {
        setThoughtsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setThoughtsOpen(false);
      }
    };

    const cardNode = cardRef.current;
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("focusin", handleFocusIn, true);
    cardNode?.addEventListener("focusout", handleFocusOut);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("focusin", handleFocusIn, true);
      cardNode?.removeEventListener("focusout", handleFocusOut);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showFloatingThoughts]);

  const portraitSide = getTrackerProfilePortraitSide(trackerPanelSide);
  const detailsSide = getOppositeTrackerProfileSide(portraitSide);
  const customFieldEntries = Object.entries(character.customFields ?? {});
  const removeLabel = `Remove ${visibleText(character.name, "character")}`;
  const statsNeedScroll =
    trackerStatStackHeight((character.stats ?? []).length, "normal", Boolean(addMode && onUpdate)) >
    FEATURED_CHARACTER_PORTRAIT_ROOMY_STAGE_REM;

  const removeAction =
    deleteMode && onRemove ? (
      <button
        type="button"
        onClick={onRemove}
        title={removeLabel}
        aria-label={removeLabel}
        className={cn(
          TRACKER_PROFILE_NAMEPLATE_HEADER_BUTTON_CLASS,
          "text-[var(--destructive)] hover:bg-[var(--destructive)]/14 hover:text-[var(--destructive)]",
        )}
      >
        <X size="0.6875rem" />
      </button>
    ) : undefined;

  return (
    <div
      ref={cardRef}
      className={cn(TRACKER_PROFILE_CARD_FRAME_CLASS, "rounded-[0.5625rem]")}
      style={getCharacterAmbienceStyle(character, profileColors)}
    >
      <div aria-hidden="true" className={TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS} />
      <div aria-hidden="true" className={TRACKER_PROFILE_SURFACE_TEXTURE_CLASS} />
      <div aria-hidden="true" className={TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS} />
      <TrackerProfileDisplayWash />
      <TrackerProfileEdgeHighlight />

      <div className={cn(TRACKER_PROFILE_GRID_CLASS, TRACKER_PROFILE_GRID_CLASS_BY_PORTRAIT_SIDE[portraitSide])}>
        <FeaturedCharacterNameplate
          character={character}
          onUpdate={onUpdate}
          hasThoughtsControl={hasThoughtsControl}
          thoughtsOpen={thoughtsOpen}
          thoughtButtonRef={thoughtButtonRef}
          thoughtControlSide={portraitSide}
          onToggleThoughts={() => setThoughtsOpen((open) => !open)}
          onToggleFeatured={onToggleFeatured}
          action={removeAction}
        />

        <div className={cn("relative z-[1] min-w-0", TRACKER_PROFILE_ORDER_CLASS_BY_SIDE[portraitSide])}>
          <FeaturedCharacterPortrait
            character={character}
            spriteCharacterId={spriteCharacterId}
            spriteExpression={spriteExpression}
            expressionSpritesEnabled={expressionSpritesEnabled}
            characterPicture={characterPicture}
            detailsSide={detailsSide}
            onUploadAvatar={onUploadAvatar}
            onPortraitFocusChange={
              onUpdate
                ? (portraitFocusX, portraitFocusY, portraitZoom) =>
                    onUpdate({ ...character, portraitFocusX, portraitFocusY, portraitZoom })
                : undefined
            }
          />
        </div>

        <div
          className={cn(
            "relative z-[1] flex min-w-0 flex-col justify-start overflow-y-auto border-[color-mix(in_srgb,var(--tracker-profile-rule,var(--border))_68%,transparent)]",
            TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_MAX_CLASS,
            TRACKER_PROFILE_ORDER_CLASS_BY_SIDE[detailsSide],
            TRACKER_PROFILE_DETAILS_SEAM_BORDER_CLASS_BY_SIDE[detailsSide],
          )}
        >
          <FeaturedFieldList character={character} onUpdate={onUpdate} sizeProfile={sizeProfile} />
        </div>
      </div>

      {showInlineThoughts && (
        <div className="relative z-[1] px-1.5 pb-1.5 pt-0.5">
          <InlineThoughtBubble
            thoughts={character.thoughts}
            onSave={onUpdate ? (thoughts) => onUpdate({ ...character, thoughts: thoughts || null }) : undefined}
            variant="featured"
            tailSide={portraitSide}
          />
        </div>
      )}

      {showFloatingThoughts && (
        <ExternalThoughtBubble
          anchorRef={cardRef}
          bubbleRef={thoughtBubbleRef}
          panelSide={trackerPanelSide}
          thoughts={character.thoughts}
          characterName={visibleText(character.name, "Character")}
          onSave={onUpdate ? (thoughts) => onUpdate({ ...character, thoughts: thoughts || null }) : undefined}
        />
      )}

      <FeaturedStatGrid
        character={character}
        onUpdate={onUpdate}
        addMode={addMode}
        deleteMode={deleteMode}
        className={statsNeedScroll ? "overflow-y-auto" : "overflow-y-hidden"}
      />

      {(customFieldEntries.length > 0 || (addMode && onUpdate)) && (
        <div className="tracker-compact-character-custom-field-list px-1.5 pb-1.5">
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
              <InlineAddRow label="Add field" onClick={() => onUpdate(addCustomFieldEntry(character))} />
            </div>
          )}
        </div>
      )}

      <div aria-hidden="true" className={TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS} />
    </div>
  );
}
