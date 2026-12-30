import { AlertTriangle } from "lucide-react";

interface LorebookUnsavedWarningProps {
  onKeepEditing: () => void;
  onDiscardAndClose: () => void;
  onSaveAndClose: () => void;
}

export function LorebookUnsavedWarning({
  onKeepEditing,
  onDiscardAndClose,
  onSaveAndClose,
}: LorebookUnsavedWarningProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2.5 text-xs"
    >
      <div className="flex items-center gap-2 font-medium text-amber-300">
        <AlertTriangle size="0.875rem" aria-hidden="true" className="shrink-0" />
        <span>You have unsaved changes</span>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onKeepEditing}
          className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
        >
          Keep editing
        </button>
        <button
          type="button"
          onClick={onDiscardAndClose}
          className="rounded-lg border border-[var(--destructive)]/30 bg-[var(--destructive)]/10 px-2.5 py-1 font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/20"
        >
          Discard &amp; close
        </button>
        <button
          type="button"
          onClick={onSaveAndClose}
          className="rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-2.5 py-1 font-medium text-white shadow-sm transition-opacity hover:opacity-95"
        >
          Save &amp; close
        </button>
      </div>
    </div>
  );
}
