import { LabelWithHelp } from "../../../../../shared/components/ui/HelpTooltip";
import { FieldRow, ToggleRow } from "./TTSFieldPrimitives";
import { formatVoiceOptionLabel, matchesElevenLabsGender, type TTSVoiceOption } from "./tts-config-helpers";

interface NpcDefaultVoicesSectionProps {
  enabled: boolean;
  maleVoices: string[];
  femaleVoices: string[];
  voiceOptions: TTSVoiceOption[];
  voicesFromProvider: boolean;
  onToggleEnabled: (checked: boolean) => void;
  onToggleVoice: (gender: "male" | "female", voiceId: string) => void;
}

interface GenderPoolProps {
  title: string;
  gender: "male" | "female";
  selectedIds: string[];
  matchedOptions: TTSVoiceOption[];
  allOptions: TTSVoiceOption[];
  onToggleVoice: (gender: "male" | "female", voiceId: string) => void;
}

function GenderVoicePool({ title, gender, selectedIds, matchedOptions, allOptions, onToggleVoice }: GenderPoolProps) {
  const usedFallback = allOptions.length > 0 && matchedOptions.length === 0;
  const displayedOptions = usedFallback ? allOptions : matchedOptions;
  const selectedSet = new Set(selectedIds);

  return (
    <div className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--foreground)]">{title}</span>
        <span className="text-xs text-[var(--muted-foreground)]">
          {allOptions.length === 0 ? "No ElevenLabs voices loaded yet." : `${selectedIds.length} selected`}
        </span>
      </div>

      {usedFallback && (
        <p className="text-xs text-[var(--muted-foreground)]">
          No {gender} voices matched automatically. Choose manually from all loaded voices.
        </p>
      )}

      {displayedOptions.length > 0 && (
        <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {displayedOptions.map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-[var(--foreground)] hover:bg-[var(--muted)]/60"
            >
              <input
                type="checkbox"
                checked={selectedSet.has(option.id)}
                onChange={() => onToggleVoice(gender, option.id)}
                className="h-3.5 w-3.5 shrink-0 rounded border-[var(--border)] accent-[var(--primary)]"
              />
              <span className="truncate">{formatVoiceOptionLabel(option)}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function NpcDefaultVoicesSection({
  enabled,
  maleVoices,
  femaleVoices,
  voiceOptions,
  voicesFromProvider,
  onToggleEnabled,
  onToggleVoice,
}: NpcDefaultVoicesSectionProps) {
  const matchedMale = voiceOptions.filter((option) => matchesElevenLabsGender(option, "male"));
  const matchedFemale = voiceOptions.filter((option) => matchesElevenLabsGender(option, "female"));

  return (
    <FieldRow
      label={
        <LabelWithHelp
          label="Random NPC Voices"
          help="Pick default ElevenLabs voice pools for unnamed or incidental male and female NPCs."
        />
      }
    >
      <div className="space-y-2.5">
        <ToggleRow label="Use default voices for random NPCs" checked={enabled} onChange={onToggleEnabled} />

        {enabled && (
          <div className="space-y-2">
            <GenderVoicePool
              title="Male NPC defaults"
              gender="male"
              selectedIds={maleVoices}
              matchedOptions={matchedMale}
              allOptions={voiceOptions}
              onToggleVoice={onToggleVoice}
            />

            <GenderVoicePool
              title="Female NPC defaults"
              gender="female"
              selectedIds={femaleVoices}
              matchedOptions={matchedFemale}
              allOptions={voiceOptions}
              onToggleVoice={onToggleVoice}
            />

            <p className="text-xs text-[var(--muted-foreground)]">
              When an NPC&apos;s gender isn&apos;t clear from context, De-Koi picks from whichever default pools have
              voices selected.
            </p>

            {!voicesFromProvider && (
              <p className="text-xs text-[var(--muted-foreground)]">
                Save your ElevenLabs API key and refresh voices to load your full provider voice catalog.
              </p>
            )}
          </div>
        )}
      </div>
    </FieldRow>
  );
}
