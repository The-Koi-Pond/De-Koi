import {
  TAG_IMPORT_OPTIONS,
  characterImportDisplayName,
  type CharacterImportMode,
  type CharacterImportRow,
  type TagImportMode,
} from "../lib/character-import-model";

interface CharacterImportOptionsPanelProps {
  importMode: CharacterImportMode;
  onImportModeChange: (mode: CharacterImportMode) => void;
  targetCharacterId: string;
  onTargetCharacterIdChange: (characterId: string) => void;
  characters: CharacterImportRow[];
  tagImportMode: TagImportMode;
  onTagImportModeChange: (mode: TagImportMode) => void;
}

const IMPORT_MODE_OPTIONS: ReadonlyArray<{
  value: CharacterImportMode;
  label: string;
  description: string;
}> = [
  {
    value: "new",
    label: "New copy",
    description: "Create a new character for each imported file.",
  },
  {
    value: "update",
    label: "Update existing",
    description: "Replace one saved character's card and keep a version snapshot.",
  },
];

export function CharacterImportOptionsPanel({
  importMode,
  onImportModeChange,
  targetCharacterId,
  onTargetCharacterIdChange,
  characters,
  tagImportMode,
  onTagImportModeChange,
}: CharacterImportOptionsPanelProps) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/35 p-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-xs font-medium text-[var(--foreground)]">Import target</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {IMPORT_MODE_OPTIONS.map((option) => {
            const selected = importMode === option.value;
            return (
              <label
                key={option.value}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                  selected
                    ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                    : "border-[var(--border)] bg-[var(--card)]/70 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]"
                }`}
              >
                <input
                  type="radio"
                  name="characterImportMode"
                  value={option.value}
                  checked={selected}
                  onChange={() => onImportModeChange(option.value)}
                  className="mt-0.5 accent-[var(--primary)]"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-[var(--foreground)]">{option.label}</span>
                  <span className="block text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                    {option.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>

        {importMode === "update" && (
          <select
            aria-label="Choose character to update"
            value={targetCharacterId}
            onChange={(event) => onTargetCharacterIdChange(event.target.value)}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]"
          >
            <option value="">Choose character to update</option>
            {characters.map((character) => (
              <option key={character.id} value={character.id}>
                {characterImportDisplayName(character)}
              </option>
            ))}
          </select>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2 border-t border-[var(--border)]/60 pt-3">
        <legend className="text-xs font-medium text-[var(--foreground)]">Imported card tags</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {TAG_IMPORT_OPTIONS.map((option) => {
            const selected = tagImportMode === option.value;
            return (
              <label
                key={option.value}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                  selected
                    ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                    : "border-[var(--border)] bg-[var(--card)]/70 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]"
                }`}
              >
                <input
                  type="radio"
                  name="tagImportMode"
                  value={option.value}
                  checked={selected}
                  onChange={() => onTagImportModeChange(option.value)}
                  className="mt-0.5 accent-[var(--primary)]"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-[var(--foreground)]">{option.label}</span>
                  <span className="block text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                    {option.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
