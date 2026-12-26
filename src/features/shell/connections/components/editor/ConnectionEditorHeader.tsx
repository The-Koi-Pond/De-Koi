import { AlertCircle, ArrowLeft, CheckCircle2, Link, Loader2, Save, Trash2, X } from "lucide-react";
import type { ConnectionTestResult } from "../../../../catalog/connections";

interface ConnectionEditorHeaderProps {
  name: string;
  onNameChange: (next: string) => void;
  dirty: boolean;
  justSaved: boolean;
  isSaving: boolean;
  saveError: string | null;
  onDismissSaveError: () => void;
  showUnsavedBanner: boolean;
  onBack: () => void;
  onKeepEditing: () => void;
  onDiscard: () => void;
  onSave: () => void;
  onSaveAndClose: () => void;
  onDelete: () => void;
  showPostSaveTestBanner: boolean;
  testConnectionPending: boolean;
  testConnectionResult: ConnectionTestResult | null;
  onRunPostSaveTest: () => void;
  onDismissPostSaveTest: () => void;
}

export function ConnectionEditorHeader({
  name,
  onNameChange,
  dirty,
  justSaved,
  isSaving,
  saveError,
  onDismissSaveError,
  showUnsavedBanner,
  onBack,
  onKeepEditing,
  onDiscard,
  onSave,
  onSaveAndClose,
  onDelete,
  showPostSaveTestBanner,
  testConnectionPending,
  testConnectionResult,
  onRunPostSaveTest,
  onDismissPostSaveTest,
}: ConnectionEditorHeaderProps) {
  return (
    <div className="shrink-0 border-b border-[var(--border)]/60 bg-[var(--card)]/90 backdrop-blur">
      <div className="flex items-center gap-2 px-4 py-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          title="Back"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <ArrowLeft size="1rem" aria-hidden="true" />
        </button>

        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/15 text-[var(--primary)]">
          <Link size="0.9375rem" aria-hidden="true" />
        </div>

        <input
          type="text"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder="Connection name…"
          aria-label="Connection name"
          className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-sm font-semibold text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:bg-[var(--background)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
        />

        <div className="flex shrink-0 items-center gap-2">
          {saveError && (
            <span className="text-xs font-medium text-[var(--destructive)] max-md:hidden">Save failed</span>
          )}
          {!dirty && justSaved && !saveError && <span className="text-xs font-medium text-emerald-500">Saved</span>}
          {dirty && !saveError && <span className="text-xs font-medium text-amber-400 max-md:hidden">Unsaved</span>}

          <button
            type="button"
            disabled={isSaving}
            onClick={onSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Save size="0.8125rem" aria-hidden="true" />
            )}
            <span>Save</span>
          </button>

          <button
            type="button"
            aria-label="Delete connection"
            title="Delete connection"
            onClick={onDelete}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
          >
            <Trash2 size="0.9375rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      {showUnsavedBanner && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
          <span className="font-medium text-amber-300">You have unsaved changes.</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onKeepEditing}
              className="rounded-md px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
            >
              Keep editing
            </button>
            <button
              type="button"
              onClick={onDiscard}
              className="rounded-md border border-[var(--border)] px-2.5 py-1 font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={onSaveAndClose}
              className="rounded-md bg-[var(--primary)] px-2.5 py-1 font-semibold text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
            >
              Save &amp; close
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--destructive)]/30 bg-[var(--destructive)]/10 px-4 py-2 text-xs text-[var(--destructive)]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle size="0.875rem" className="shrink-0" aria-hidden="true" />
            <span className="truncate">{saveError}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={onDismissSaveError}
            className="shrink-0 rounded p-1 hover:bg-[var(--destructive)]/20"
          >
            <X size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      )}

      {showPostSaveTestBanner && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 bg-[var(--secondary)]/70 px-4 py-2 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2">
            {testConnectionPending ? (
              <>
                <Loader2 size="0.875rem" className="shrink-0 animate-spin text-[var(--primary)]" aria-hidden="true" />
                <span className="text-[var(--foreground)]">Testing connection…</span>
              </>
            ) : testConnectionResult?.success ? (
              <>
                <CheckCircle2 size="0.875rem" className="shrink-0 text-emerald-500" aria-hidden="true" />
                <span className="text-emerald-400">{testConnectionResult.message || "Connection verified."}</span>
              </>
            ) : testConnectionResult && !testConnectionResult.success ? (
              <>
                <AlertCircle size="0.875rem" className="shrink-0 text-[var(--destructive)]" aria-hidden="true" />
                <span className="text-[var(--destructive)]">
                  {testConnectionResult.message || testConnectionResult.error || "Connection test failed."}
                </span>
              </>
            ) : (
              <span className="text-[var(--muted-foreground)]">
                Saved. Want to check that De-Koi can reach this connection?
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {!testConnectionResult?.success && (
              <button
                type="button"
                disabled={testConnectionPending}
                onClick={onRunPostSaveTest}
                className="rounded-md bg-[var(--primary)] px-2.5 py-1 font-semibold text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
              >
                {testConnectionResult ? "Test again" : "Test connection"}
              </button>
            )}
            <button
              type="button"
              aria-label="Hide connection check"
              onClick={onDismissPostSaveTest}
              className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <X size="0.75rem" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
