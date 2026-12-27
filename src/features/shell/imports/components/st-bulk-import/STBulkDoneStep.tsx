import { AlertCircle, AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import type { STBulkCardCheck, STBulkCategoryKey, STBulkImportResult } from "../../lib/st-bulk-import-model";

interface STBulkDoneStepProps {
  importResult: STBulkImportResult;
  cardCheck: STBulkCardCheck | null;
  onReset: () => void;
  onClose: () => void;
}

const STAT_CARDS: Array<{ key: STBulkCategoryKey; label: string }> = [
  { key: "characters", label: "Characters" },
  { key: "chats", label: "Chats" },
  { key: "groupChats", label: "Group Chats" },
  { key: "presets", label: "Presets" },
  { key: "lorebooks", label: "Lorebooks" },
  { key: "backgrounds", label: "Backgrounds" },
  { key: "personas", label: "Personas" },
];

interface ImportedCardCheckNoticeProps {
  cardCheck: STBulkCardCheck | null;
  characterIds: string[];
  onReset: () => void;
}

function ImportedCardCheckNotice({ cardCheck, characterIds, onReset }: ImportedCardCheckNoticeProps) {
  if (cardCheck === null) {
    return (
      <div className="rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2.5 text-xs text-[var(--muted-foreground)]">
        To check the imported cards, use Characters &gt; Import &gt; Check my cards.
      </div>
    );
  }

  if (cardCheck.status === "checking") {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2.5 text-xs text-[var(--muted-foreground)]"
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        <span>Checking the imported cards…</span>
      </div>
    );
  }

  if (cardCheck.status === "failed") {
    return (
      <div
        role="alert"
        className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2.5 text-xs text-[var(--destructive)]"
      >
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Card check failed: {cardCheck.error}. You can rerun it from Characters &gt; Import &gt; Check my cards.
        </span>
      </div>
    );
  }

  const cardWord = cardCheck.checked === 1 ? "card" : "cards";

  if (cardCheck.flagged === 0) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
      >
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Card check: nothing to fix in the {cardCheck.checked} imported {cardWord}.
        </span>
      </div>
    );
  }

  const verb = cardCheck.flagged === 1 ? "has" : "have";

  const handleReview = () => {
    const idsToReview = characterIds;
    onReset();
    useUIStore.getState().openModal("card-check", { characterIds: idsToReview });
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {cardCheck.flagged} of {cardCheck.checked} imported {cardWord} {verb} something that may trip up the model.
        </span>
      </div>
      <button
        type="button"
        onClick={handleReview}
        className="shrink-0 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-500/25 dark:text-amber-200"
      >
        Review
      </button>
    </div>
  );
}

export function STBulkDoneStep({ importResult, cardCheck, onReset, onClose }: STBulkDoneStepProps) {
  return (
    <div className="space-y-4">
      {importResult.success ? (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Import complete!</span>
        </div>
      ) : (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2.5 text-sm font-medium text-[var(--destructive)]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{importResult.error ?? "Import failed"}</span>
        </div>
      )}

      {importResult.success && (
        <div className="grid grid-cols-2 gap-2">
          {STAT_CARDS.map(({ key, label }) => (
            <div
              key={key}
              className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2"
            >
              <span className="text-xs text-[var(--muted-foreground)]">{label}</span>
              <span className="text-sm font-semibold text-[var(--foreground)]">{importResult.imported[key]}</span>
            </div>
          ))}
        </div>
      )}

      {importResult.success && importResult.imported.characters > 0 && (
        <ImportedCardCheckNotice cardCheck={cardCheck} characterIds={importResult.characterIds} onReset={onReset} />
      )}

      {importResult.errors.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Warnings ({importResult.errors.length})</span>
          </div>
          <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
            {importResult.errors.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
        >
          Done
        </button>
      </div>
    </div>
  );
}
