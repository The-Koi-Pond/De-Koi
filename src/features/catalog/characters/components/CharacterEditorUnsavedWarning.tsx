interface CharacterEditorUnsavedWarningProps {
  avatarUploading: boolean;
  saving: boolean;
  onDiscard: () => void;
  onKeepEditing: () => void;
  onSaveAndClose: () => void;
}

export function CharacterEditorUnsavedWarning({
  avatarUploading,
  saving,
  onDiscard,
  onKeepEditing,
  onSaveAndClose,
}: CharacterEditorUnsavedWarningProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 md:px-6"
    >
      <span className="font-medium">You have unsaved changes. Close without saving?</span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onKeepEditing}
          className="rounded-lg border border-amber-400/30 px-2.5 py-1 font-medium text-amber-100 transition-colors hover:bg-amber-500/20"
        >
          Keep editing
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={avatarUploading}
          className="rounded-lg bg-red-500/20 px-2.5 py-1 font-medium text-red-200 transition-colors hover:bg-red-500/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Discard &amp; close
        </button>
        <button
          type="button"
          onClick={onSaveAndClose}
          disabled={saving || avatarUploading}
          className="rounded-lg bg-[var(--primary)] px-2.5 py-1 font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Save &amp; close
        </button>
      </div>
    </div>
  );
}
