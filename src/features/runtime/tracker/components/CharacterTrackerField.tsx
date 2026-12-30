import type { ReactNode } from "react";
import { cn } from "../../../../shared/lib/utils";
import { InlineEdit } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";
import "../styles/profile-fields.css";

export type CompactCharacterFieldTone = "mood" | "appearance" | "outfit" | "thoughts";

export const COMPACT_CHARACTER_MOOD_EDIT_CLASS = "tracker-compact-field-mood-edit";
export const COMPACT_CHARACTER_MOOD_STATIC_CLASS = "tracker-compact-field-mood-static";

const COMPACT_FIELD_TONE_CLASS: Record<CompactCharacterFieldTone, string> = {
  mood: "tracker-compact-field-tone--mood",
  appearance: "tracker-compact-field-tone--appearance",
  outfit: "tracker-compact-field-tone--outfit",
  thoughts: "tracker-compact-field-tone--thoughts",
};

export function CompactCharacterField({
  icon,
  label,
  value,
  onSave,
  placeholder,
  tone,
  editClassName,
  staticClassName,
  previewLineCount,
}: {
  icon: ReactNode;
  label: string;
  value: string | null | undefined;
  onSave?: (value: string) => void;
  placeholder?: string;
  tone: CompactCharacterFieldTone;
  editClassName?: string;
  staticClassName?: string;
  previewLineCount?: 2 | 3 | 4 | "full";
}) {
  if (!onSave && !value) return null;

  const fallback = placeholder ?? label;
  const displayTitle = `${label}: ${visibleText(value, fallback)}`;

  return (
    <div className="tracker-compact-character-field" title={displayTitle}>
      <span className={cn("tracker-compact-character-field__icon", COMPACT_FIELD_TONE_CLASS[tone])} aria-hidden="true">
        {icon}
      </span>
      {onSave ? (
        <InlineEdit
          value={value ?? ""}
          onSave={onSave}
          placeholder={fallback}
          title={displayTitle}
          className={cn("tracker-compact-character-field__edit", editClassName)}
          previewLineCount={previewLineCount}
          showEditHint={false}
        />
      ) : (
        <span
          className={cn(
            "relative z-[1] min-w-0 truncate text-[color:var(--tracker-profile-text,var(--foreground))]",
            staticClassName,
          )}
        >
          {visibleText(value, fallback)}
        </span>
      )}
    </div>
  );
}
