import { CheckCircle2, Loader2, Save, Tag } from "lucide-react";
import type { GeneratedCharacterData } from "../lib/character-maker-model";

interface CharacterMakerGeneratedPreviewProps {
  generated: GeneratedCharacterData;
  confirmedName: string;
  onConfirmedNameChange: (name: string) => void;
  saving: boolean;
  onSave: () => void;
}

const MAX_DESCRIPTION_CHARS = 200;
const MAX_TAGS = 5;

function truncatePreview(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength).trimEnd()}…`;
}

export function CharacterMakerGeneratedPreview({
  generated,
  confirmedName,
  onConfirmedNameChange,
  saving,
  onSave,
}: CharacterMakerGeneratedPreviewProps) {
  const description =
    typeof generated.description === "string" ? truncatePreview(generated.description, MAX_DESCRIPTION_CHARS) : "";
  const tags = Array.isArray(generated.tags)
    ? generated.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).slice(0, MAX_TAGS)
    : [];

  const sections: Array<{ label: string; value: string }> = [
    { label: "Personality", value: generated.personality?.trim() ?? "" },
    { label: "Backstory", value: generated.backstory?.trim() ?? "" },
    { label: "Appearance", value: generated.appearance?.trim() ?? "" },
    { label: "First Message", value: generated.first_mes?.trim() ?? "" },
  ].filter((section) => section.value.length > 0);

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
        <CheckCircle2 size="0.9375rem" aria-hidden="true" />
        <span>Character Generated!</span>
      </div>

      <div>
        <label htmlFor="character-maker-confirmed-name" className="sr-only">
          Confirm character name
        </label>
        <input
          id="character-maker-confirmed-name"
          type="text"
          value={confirmedName}
          onChange={(event) => onConfirmedNameChange(event.target.value)}
          disabled={saving}
          placeholder="Character name..."
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
        />
      </div>

      {description && <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{description}</p>}

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag, index) => (
            <span
              key={`${tag}-${index}`}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]"
            >
              <Tag size="0.625rem" aria-hidden="true" />
              <span>{tag}</span>
            </span>
          ))}
        </div>
      )}

      {sections.length > 0 && (
        <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-0.5">
          {sections.map((section) => (
            <div key={section.label} className="rounded-lg border border-[var(--border)]/70 bg-[var(--card)]/80 p-2.5">
              <div className="text-[0.625rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                {section.label}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--foreground)]">
                {section.value}
              </p>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onSave}
        disabled={saving || !confirmedName.trim()}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? (
          <>
            <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
            <span>Saving…</span>
          </>
        ) : (
          <>
            <Save size="0.875rem" aria-hidden="true" />
            <span>Save &amp; Edit Character</span>
          </>
        )}
      </button>
    </div>
  );
}
