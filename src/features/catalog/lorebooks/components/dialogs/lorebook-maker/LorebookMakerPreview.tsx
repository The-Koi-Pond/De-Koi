import { AlertCircle, BookOpen, CheckCircle, Loader2, Plus } from "lucide-react";
import { NEW_LOREBOOK_TARGET, type BatchProgress, type GeneratedLorebookPayload } from "./lorebook-maker-helpers";

interface LorebookMakerPreviewProps {
  streaming: boolean;
  streamText: string;
  batchProgress: BatchProgress | null;
  error: string | null;
  generated: GeneratedLorebookPayload | null;
  targetLorebookId: string;
  saved: boolean;
  saving: boolean;
  onSaveNewLorebook: () => void;
}

export function LorebookMakerPreview({
  streaming,
  streamText,
  batchProgress,
  error,
  generated,
  targetLorebookId,
  saved,
  saving,
  onSaveNewLorebook,
}: LorebookMakerPreviewProps) {
  const entries = generated?.entries ?? [];

  return (
    <>
      {(streaming || streamText) && !generated && (
        <div className="flex flex-col gap-2">
          {batchProgress && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300">
              <Loader2 size="0.75rem" className="shrink-0 animate-spin" aria-hidden="true" />
              <span>
                Batch {batchProgress.batch}/{batchProgress.totalBatches}
                {batchProgress.entriesSoFar > 0 ? ` · ${batchProgress.entriesSoFar} entries so far` : ""}
              </span>
            </div>
          )}
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)]/60 bg-[var(--secondary)]/80 p-3 font-mono text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
            {streamText}
            {streaming && (
              <span className="ml-0.5 inline-block animate-pulse text-[var(--primary)]" aria-hidden="true">
                ▋
              </span>
            )}
          </pre>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
        >
          <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {generated && (
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpen size="0.9375rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                {generated.lorebook_name || "Generated Lorebook"}
              </h3>
              {generated.category && (
                <span className="rounded-full bg-[var(--primary)]/15 px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-wide text-[var(--primary)]">
                  {generated.category}
                </span>
              )}
            </div>
            {generated.lorebook_description && (
              <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{generated.lorebook_description}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-medium text-[var(--muted-foreground)]">{entries.length} entries generated</p>
            {entries.length > 0 && (
              <ul className="flex max-h-52 flex-col gap-1.5 overflow-y-auto pr-1">
                {entries.map((entry, index) => {
                  const previewKeys = (entry.keys ?? []).slice(0, 3).join(", ");
                  return (
                    <li
                      key={`${entry.name ?? "entry"}-${index}`}
                      className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)]/50 bg-[var(--card)] px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[var(--foreground)]">
                          {entry.name || "Untitled"}
                        </p>
                        {previewKeys && (
                          <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{previewKeys}</p>
                        )}
                      </div>
                      {entry.tag && (
                        <span className="shrink-0 rounded-md bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                          {entry.tag}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {!saved && targetLorebookId === NEW_LOREBOOK_TARGET && (
            <button
              type="button"
              onClick={onSaveNewLorebook}
              disabled={saving}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Plus size="0.875rem" aria-hidden="true" />
                  <span>Create Lorebook & Save Entries</span>
                </>
              )}
            </button>
          )}

          {saved && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-400"
            >
              <CheckCircle size="0.875rem" className="shrink-0" aria-hidden="true" />
              <span>Entries saved successfully!</span>
            </div>
          )}
        </div>
      )}
    </>
  );
}
