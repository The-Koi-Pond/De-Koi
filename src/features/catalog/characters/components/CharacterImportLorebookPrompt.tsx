import { BookOpen } from "lucide-react";
import type { EmbeddedLorebookImportPreview } from "../../../../shared/lib/character-import";

interface CharacterImportLorebookPromptProps {
  files: File[];
  previews: EmbeddedLorebookImportPreview[];
  onChoose: (files: File[], importEmbeddedLorebook: boolean) => void;
}

export function CharacterImportLorebookPrompt({ files, previews, onChoose }: CharacterImportLorebookPromptProps) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--primary)]/40 bg-[var(--primary)]/10 p-3.5">
      <div className="flex items-start gap-2.5">
        <BookOpen size="1rem" className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Embedded lorebook found</h3>
          <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
            Import the embedded lorebook entries as standalone lorebooks too?
          </p>
        </div>
      </div>

      <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--border)]/70 bg-[var(--card)]/80 px-3 py-2 text-xs">
        {previews.map((preview, index) => {
          const count = preview.embeddedLorebookEntries;
          return (
            <li key={`${preview.filename}-${index}`} className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-[var(--foreground)]">{preview.name ?? preview.filename}</span>
              <span className="shrink-0 text-[0.6875rem] text-[var(--muted-foreground)]">
                {count} {count === 1 ? "entry" : "entries"}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => onChoose(files, false)}
          className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
        >
          No Import
        </button>
        <button
          type="button"
          onClick={() => onChoose(files, true)}
          className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
        >
          Import Lorebook
        </button>
      </div>
    </div>
  );
}
