import { ArrowLeft, BookOpen, Save, Trash2, Upload } from "lucide-react";

interface LorebookEditorHeaderProps {
  name: string;
  category: string;
  entryCount: number;
  dirty: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
  onExport: () => void;
  onDelete: () => void;
}

export function LorebookEditorHeader({
  name,
  category,
  entryCount,
  dirty,
  saving,
  onClose,
  onSave,
  onExport,
  onDelete,
}: LorebookEditorHeaderProps) {
  return (
    <header className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back"
          title="Back"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <ArrowLeft size="1rem" />
        </button>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-sm">
          <BookOpen size="1rem" />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-[var(--foreground)]">{name}</h2>
          <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
            {entryCount} {entryCount === 1 ? "entry" : "entries"} • {category}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-all hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Save size="0.8125rem" />
          <span>{saving ? "Saving…" : "Save"}</span>
        </button>
        <button
          type="button"
          onClick={onExport}
          title="Export lorebook"
          aria-label="Export lorebook"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <Upload size="0.875rem" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          title="Delete lorebook"
          aria-label="Delete lorebook"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--secondary)] text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/15"
        >
          <Trash2 size="0.875rem" />
        </button>
      </div>
    </header>
  );
}
