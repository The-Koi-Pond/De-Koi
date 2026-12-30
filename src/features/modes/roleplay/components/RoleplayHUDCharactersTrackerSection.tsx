import { useCallback, useRef } from "react";
import { ImagePlus, Plus, Sparkles, X } from "lucide-react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import { AvatarImage } from "../../../../shared/components/ui/AvatarImage";
import { cn } from "../../../../shared/lib/utils";
import {
  TRACKER_SECTION_AGENT_TYPES,
  appendTrackerListItem,
  createManualPresentCharacter,
  removeTrackerListItem,
  replaceTrackerListItem,
  useTrackerCharacterAvatarActions,
} from "../../../runtime/world-state/index";
import { InlineEdit } from "./RoleplayHUDInlineEdit";
import { LabeledEdit, TrackerSectionRefresh } from "./RoleplayHUDPanelPrimitives";
import { StatBarEditable } from "./RoleplayHUDStatControls";
import {
  bodyClass,
  emptyClass,
  headerClass,
  sectionPadding,
  type TrackerRetryControls,
  type TrackerSectionLayout,
} from "./RoleplayHUDTrackerSectionLayout";

interface CharactersTrackerSectionProps extends TrackerRetryControls {
  characters: PresentCharacter[];
  onUpdate: (characters: PresentCharacter[]) => void;
  chatId?: string | null;
  layout?: TrackerSectionLayout;
}

export function CharactersTrackerSection({
  characters,
  onUpdate,
  chatId,
  layout = "panel",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CharactersTrackerSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadIndexRef = useRef<number | null>(null);

  const {
    autoGenerateCharacterAvatars,
    canToggleAutoGenerateCharacterAvatars,
    isUpdatingAutoGenerateCharacterAvatars,
    toggleAutoGenerateCharacterAvatars,
    uploadCharacterAvatar,
  } = useTrackerCharacterAvatarActions({
    chatId,
    characters,
    onUpdateCharacters: onUpdate,
    agentConfigLookupEnabled: layout === "panel",
  });

  const handleOpenAvatarPicker = useCallback((index: number) => {
    uploadIndexRef.current = index;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  }, []);

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      const index = uploadIndexRef.current;
      uploadIndexRef.current = null;
      event.target.value = "";
      if (!file || index === null) return;
      void uploadCharacterAvatar(index, file);
    },
    [uploadCharacterAvatar],
  );

  return (
    <div className={sectionPadding(layout)}>
      {layout === "panel" && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
        />
      )}

      <div className={headerClass(layout)}>
        <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">
          {layout === "combined" ? `Characters (${characters.length})` : "Present Characters"}
        </span>

        <div className="flex items-center gap-1">
          <TrackerSectionRefresh
            agentType={TRACKER_SECTION_AGENT_TYPES.characters}
            onRerunSingleTracker={onRerunSingleTracker}
            busy={isTrackerRetryBusy}
            title="Re-run character tracker only"
          />

          {layout === "panel" && canToggleAutoGenerateCharacterAvatars && (
            <button
              type="button"
              onClick={toggleAutoGenerateCharacterAvatars}
              disabled={isUpdatingAutoGenerateCharacterAvatars}
              title={`Auto-generate avatars: ${autoGenerateCharacterAvatars ? "ON" : "OFF"}`}
              aria-label={`Auto-generate avatars: ${autoGenerateCharacterAvatars ? "ON" : "OFF"}`}
              aria-pressed={autoGenerateCharacterAvatars}
              className={cn(
                "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-medium transition-colors disabled:opacity-50",
                autoGenerateCharacterAvatars
                  ? "bg-violet-500/20 text-violet-300 ring-1 ring-violet-500/35"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <Sparkles size="0.5625rem" aria-hidden="true" />
              <span>Auto</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onUpdate(appendTrackerListItem(characters, createManualPresentCharacter({ emoji: "👤" })))}
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/15"
          >
            <Plus size="0.625rem" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>

      <div className={bodyClass(layout, "space-y-1.5")}>
        {characters.length === 0 ? (
          <p className={emptyClass(layout)}>No characters in scene</p>
        ) : (
          characters.map((char, idx) => (
            <div
              key={char.characterId ?? idx}
              className="group/char rounded-lg border border-[var(--border)]/70 bg-[var(--background)]/40 p-2"
            >
              <div className="mb-1 flex items-center gap-1.5">
                {layout === "combined" ? (
                  <InlineEdit
                    value={char.emoji || "👤"}
                    onSave={(emoji) =>
                      onUpdate(replaceTrackerListItem(characters, idx, { ...char, emoji: emoji || "👤" }))
                    }
                    placeholder="👤"
                    className="w-7 shrink-0 text-center text-xs"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => handleOpenAvatarPicker(idx)}
                    title={char.avatarPath ? "Change avatar" : "Upload avatar"}
                    aria-label={
                      char.avatarPath
                        ? `Change ${char.name || "character"} avatar`
                        : `Upload ${char.name || "character"} avatar`
                    }
                    className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--muted)]/50 text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/60 hover:text-[var(--foreground)]"
                  >
                    {char.avatarPath ? (
                      <AvatarImage
                        src={char.avatarPath}
                        alt={char.name || "Character avatar"}
                        className="h-full w-full rounded-full"
                      />
                    ) : (
                      <ImagePlus size="0.75rem" aria-hidden="true" />
                    )}
                  </button>
                )}

                <InlineEdit
                  value={char.name}
                  onSave={(name) => onUpdate(replaceTrackerListItem(characters, idx, { ...char, name }))}
                  placeholder="Name"
                  className="min-w-0 flex-1 text-[0.6875rem] font-medium text-[var(--foreground)]"
                />

                <button
                  type="button"
                  onClick={() => onUpdate(removeTrackerListItem(characters, idx))}
                  title="Remove character"
                  aria-label={`Remove ${char.name || "character"}`}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] md:opacity-0 md:group-hover/char:opacity-100 md:focus-visible:opacity-100"
                >
                  <X size="0.625rem" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                <LabeledEdit
                  label="Mood"
                  value={char.mood ?? ""}
                  onSave={(mood) => onUpdate(replaceTrackerListItem(characters, idx, { ...char, mood }))}
                />
                <LabeledEdit
                  label="Look"
                  value={char.appearance ?? ""}
                  onSave={(appearance) =>
                    onUpdate(replaceTrackerListItem(characters, idx, { ...char, appearance: appearance || null }))
                  }
                />
                <LabeledEdit
                  label="Outfit"
                  value={char.outfit ?? ""}
                  onSave={(outfit) =>
                    onUpdate(replaceTrackerListItem(characters, idx, { ...char, outfit: outfit || null }))
                  }
                />
                <LabeledEdit
                  label="Thinks"
                  value={char.thoughts ?? ""}
                  onSave={(thoughts) =>
                    onUpdate(replaceTrackerListItem(characters, idx, { ...char, thoughts: thoughts || null }))
                  }
                />
              </div>

              {char.stats && char.stats.length > 0 && (
                <div className="mt-1.5 space-y-1 border-t border-[var(--border)]/50 pt-1.5">
                  {char.stats.map((stat, statIdx) => (
                    <StatBarEditable
                      key={stat.statId || statIdx}
                      stat={stat}
                      onUpdateValue={(value) => {
                        const nextStats = replaceTrackerListItem(char.stats, statIdx, { ...stat, value });
                        onUpdate(replaceTrackerListItem(characters, idx, { ...char, stats: nextStats }));
                      }}
                      onUpdateMax={(max) => {
                        const nextStats = replaceTrackerListItem(char.stats, statIdx, { ...stat, max });
                        onUpdate(replaceTrackerListItem(characters, idx, { ...char, stats: nextStats }));
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
