import { Plus, X } from "lucide-react";
import type { TTSSource, TTSVoiceAssignment } from "../../../../../engine/contracts/types/tts";
import { LabelWithHelp } from "../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../shared/lib/utils";
import { FieldRow, TTS_INPUT_CLASS } from "./TTSFieldPrimitives";
import { formatVoiceOptionLabel, type TTSCharacterOption, type TTSVoiceOption } from "./tts-config-helpers";

interface CharacterVoicesSectionProps {
  source: TTSSource;
  voice: string;
  voiceOptions: TTSVoiceOption[];
  fetchingVoices: boolean;
  voicesProviderError?: string;
  characterOptions: TTSCharacterOption[];
  voiceAssignments: TTSVoiceAssignment[];
  onChangeAssignments: (next: TTSVoiceAssignment[]) => void;
}

export function CharacterVoicesSection({
  source,
  voice,
  voiceOptions,
  fetchingVoices,
  voicesProviderError,
  characterOptions,
  voiceAssignments,
  onChangeAssignments,
}: CharacterVoicesSectionProps) {
  const assignedCharacterIds = new Set(voiceAssignments.map((item) => item.characterId).filter(Boolean));
  const allCharactersAssigned =
    characterOptions.length > 0 && characterOptions.every((option) => assignedCharacterIds.has(option.id));

  const handleUpdateRow = (index: number, patch: Partial<TTSVoiceAssignment>) => {
    const next = voiceAssignments.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row));
    onChangeAssignments(next);
  };

  const handleRemoveRow = (index: number) => {
    onChangeAssignments(voiceAssignments.filter((_, rowIndex) => rowIndex !== index));
  };

  const handleAddRow = () => {
    const candidate = characterOptions.find((option) => !assignedCharacterIds.has(option.id)) ?? characterOptions[0];
    if (!candidate) return;
    onChangeAssignments([
      ...voiceAssignments,
      {
        characterId: candidate.id,
        characterName: candidate.name,
        voice: voiceOptions[0]?.id ?? voice,
        deliveryTag: "",
      },
    ]);
  };

  return (
    <FieldRow
      label={
        <LabelWithHelp
          label="Character Voices"
          help="Assign a dedicated voice to each character so dialogue routes by speaker."
        />
      }
    >
      <div className="space-y-2">
        {voicesProviderError && !fetchingVoices && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Provider voice lookup failed: {voicesProviderError}. Showing fallback voices.
          </p>
        )}

        {voiceAssignments.length === 0 ? (
          <p className="text-xs text-[var(--muted-foreground)]">Add a character voice to route TTS by speaker.</p>
        ) : (
          <div className="space-y-2">
            {voiceAssignments.map((assignment, index) => {
              const otherAssignedIds = new Set(
                voiceAssignments
                  .filter((_, rowIndex) => rowIndex !== index)
                  .map((item) => item.characterId)
                  .filter(Boolean),
              );

              return (
                <div
                  key={`${assignment.characterId || "row"}-${index}`}
                  className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 p-2"
                >
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Character ${index + 1}`}
                      value={assignment.characterId}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        const matched = characterOptions.find((option) => option.id === nextId);
                        handleUpdateRow(index, {
                          characterId: nextId,
                          characterName: matched?.name ?? "",
                        });
                      }}
                      className={cn(TTS_INPUT_CLASS, "min-w-0 flex-1")}
                    >
                      <option value="">Select character</option>
                      {characterOptions.map((option) => (
                        <option key={option.id} value={option.id} disabled={otherAssignedIds.has(option.id)}>
                          {option.label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label={`Voice for ${assignment.characterName || `character ${index + 1}`}`}
                      value={assignment.voice}
                      disabled={fetchingVoices || voiceOptions.length === 0}
                      onChange={(event) => handleUpdateRow(index, { voice: event.target.value })}
                      className={cn(TTS_INPUT_CLASS, "min-w-0 flex-1")}
                    >
                      {source === "elevenlabs" && <option value="">Select voice</option>}
                      {voiceOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {formatVoiceOptionLabel(option)}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      title="Remove character voice"
                      onClick={() => handleRemoveRow(index)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {source === "elevenlabs" && (
                    <input
                      id={`tts-voice-delivery-tag-${index}`}
                      type="text"
                      maxLength={80}
                      aria-label={`Tag before every sentence for ${assignment.characterName || "this character"}`}
                      placeholder="Tag before every sentence (empty: the card's accent, if it names one)"
                      value={assignment.deliveryTag ?? ""}
                      onChange={(event) => handleUpdateRow(index, { deliveryTag: event.target.value })}
                      className={TTS_INPUT_CLASS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          disabled={voiceOptions.length === 0 || characterOptions.length === 0 || allCharactersAssigned}
          onClick={handleAddRow}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add character voice</span>
        </button>

        {characterOptions.length === 0 && (
          <p className="text-xs text-[var(--muted-foreground)]">
            Add characters in the Characters tab before assigning character voices.
          </p>
        )}
      </div>
    </FieldRow>
  );
}
