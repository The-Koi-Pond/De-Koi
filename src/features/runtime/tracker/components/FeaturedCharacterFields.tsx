import { Eye, Shirt, Smile } from "lucide-react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import type { TrackerPanelSizeProfile } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { addPresentCharacterStat } from "../../world-state/index";
import { InlineEdit, TRACKER_PROFILE_FIELD_TILE_CLASS } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";
import { StatList } from "./tracker-data-sidebar.stats";
import { getFeaturedCharacterStatDensity } from "./tracker-stat-layout";
import "../styles/profile-fields.css";

function getFeaturedFieldLineCounts(sizeProfile: TrackerPanelSizeProfile): {
  mood: 2 | 3 | 4 | "full";
  look: 2 | 3 | 4 | "full";
  outfit: 2 | 3 | 4 | "full";
} {
  if (sizeProfile === "expanded") {
    return { mood: 2, look: 4, outfit: 4 };
  }
  if (sizeProfile === "standard") {
    return { mood: 2, look: 3, outfit: 3 };
  }
  return { mood: 2, look: 2, outfit: 2 };
}

export function FeaturedFieldList({
  character,
  onUpdate,
  sizeProfile,
  className,
}: {
  character: PresentCharacter;
  onUpdate?: (character: PresentCharacter) => void;
  sizeProfile: TrackerPanelSizeProfile;
  className?: string;
}) {
  const lines = getFeaturedFieldLineCounts(sizeProfile);
  const fields = [
    {
      key: "mood",
      label: "Mood",
      placeholder: "Mood",
      value: character.mood,
      icon: <Smile size="0.625rem" />,
      iconToneClass: "tracker-featured-field-icon--mood",
      lineCount: lines.mood,
      italic: true,
      onSave: onUpdate ? (mood: string) => onUpdate({ ...character, mood }) : undefined,
    },
    {
      key: "appearance",
      label: "Look",
      placeholder: "Look",
      value: character.appearance,
      icon: <Eye size="0.625rem" />,
      iconToneClass: "tracker-featured-field-icon--appearance",
      lineCount: lines.look,
      italic: false,
      onSave: onUpdate ? (appearance: string) => onUpdate({ ...character, appearance: appearance || null }) : undefined,
    },
    {
      key: "outfit",
      label: "Outfit",
      placeholder: "Outfit",
      value: character.outfit,
      icon: <Shirt size="0.625rem" />,
      iconToneClass: "tracker-featured-field-icon--outfit",
      lineCount: lines.outfit,
      italic: false,
      onSave: onUpdate ? (outfit: string) => onUpdate({ ...character, outfit: outfit || null }) : undefined,
    },
  ].filter((field) => field.onSave || Boolean(field.value?.trim()));

  if (fields.length === 0) return null;

  return (
    <div className={cn("grid gap-1 p-1", className)}>
      {fields.map((field) => {
        const displayTitle = `${field.label}: ${visibleText(field.value, field.placeholder)}`;
        return (
          <div key={field.key} className={TRACKER_PROFILE_FIELD_TILE_CLASS} title={displayTitle}>
            <span className={cn("tracker-featured-field-icon", field.iconToneClass)} aria-hidden="true">
              {field.icon}
            </span>
            {field.onSave ? (
              <InlineEdit
                value={field.value ?? ""}
                onSave={field.onSave}
                placeholder={field.placeholder}
                title={displayTitle}
                previewLineCount={field.lineCount}
                showEditHint={false}
                className={cn(
                  "relative z-[1] w-full min-w-0 px-0.5 py-0 text-[0.625rem] leading-[0.875rem] text-[color:var(--tracker-profile-text,var(--foreground))] hover:bg-[var(--accent)]/25",
                  field.italic && "font-medium italic",
                )}
              />
            ) : (
              <span
                className={cn(
                  "relative z-[1] min-w-0 break-words text-[0.625rem] leading-[0.875rem] text-[color:var(--tracker-profile-text,var(--foreground))]",
                  field.italic && "font-medium italic",
                )}
              >
                {visibleText(field.value, field.placeholder)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FeaturedStatGrid({
  character,
  onUpdate,
  addMode = false,
  deleteMode = false,
  className,
}: {
  character: PresentCharacter;
  onUpdate?: (character: PresentCharacter) => void;
  addMode?: boolean;
  deleteMode?: boolean;
  className?: string;
}) {
  const stats = character.stats ?? [];
  if (stats.length === 0 && !(addMode && onUpdate)) return null;

  const density = getFeaturedCharacterStatDensity(stats.length, Boolean(addMode && onUpdate));

  return (
    <div className={cn("tracker-featured-stat-shelf overflow-y-auto", className)}>
      <StatList
        stats={stats}
        onChange={onUpdate ? (nextStats) => onUpdate({ ...character, stats: nextStats }) : undefined}
        onAdd={onUpdate ? () => onUpdate(addPresentCharacterStat(character)) : undefined}
        density={density}
        visualTone="instrument"
        wideColumns
        addMode={addMode}
        deleteMode={deleteMode}
      />
    </div>
  );
}
