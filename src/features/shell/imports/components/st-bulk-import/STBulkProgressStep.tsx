import { Loader2 } from "lucide-react";
import type { STBulkCategoryKey, STBulkImportProgress } from "../../lib/st-bulk-import-model";

interface STBulkProgressStepProps {
  progress: STBulkImportProgress | null;
}

const PROGRESS_CATEGORIES: Array<{ key: STBulkCategoryKey; label: string }> = [
  { key: "characters", label: "Characters" },
  { key: "chats", label: "Chats" },
  { key: "groupChats", label: "Group Chats" },
  { key: "presets", label: "Presets" },
  { key: "lorebooks", label: "Lorebooks" },
  { key: "backgrounds", label: "Backgrounds" },
  { key: "personas", label: "Personas" },
];

export function STBulkProgressStep({ progress }: STBulkProgressStepProps) {
  const percent = progress ? Math.round((progress.current / Math.max(progress.total, 1)) * 100) : 0;
  const importedEntries = progress ? PROGRESS_CATEGORIES.filter(({ key }) => progress.imported[key] > 0) : [];

  return (
    <div className="flex flex-col items-center space-y-4 py-8 text-center">
      <Loader2 className="h-8 w-8 animate-spin text-[var(--primary)]" aria-hidden="true" />
      <p className="text-sm font-semibold text-[var(--foreground)]">Importing your data...</p>

      {progress ? (
        <div className="w-full max-w-md space-y-3 text-left">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
            <span className="font-medium text-[var(--foreground)]">{progress.category}</span>
            <span>
              {progress.current} / {progress.total}
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--secondary)]"
          >
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
            />
          </div>

          {progress.item && (
            <p className="truncate text-center text-xs text-[var(--muted-foreground)]">{progress.item}</p>
          )}

          {importedEntries.length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {importedEntries.map(({ key, label }) => (
                <span
                  key={key}
                  className="rounded-full border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-0.5 text-xs text-[var(--foreground)]"
                >
                  {label}: {progress.imported[key]}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-[var(--muted-foreground)]">Preparing...</p>
      )}
    </div>
  );
}
