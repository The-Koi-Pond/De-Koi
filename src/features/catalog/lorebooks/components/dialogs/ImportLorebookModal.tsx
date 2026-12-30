import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, FileJson, Loader2, Upload } from "lucide-react";

import { importApi } from "../../../../../shared/api/import-api";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { lorebookKeys } from "../../query-keys";

interface ImportLorebookModalProps {
  open: boolean;
  onClose: () => void;
}

interface ImportFileResult {
  filename: string;
  success: boolean;
  message: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isMarinaraEnvelope(json: Record<string, unknown>): boolean {
  return json.version === 1 && typeof json.type === "string" && json.type.startsWith("marinara_");
}

function describeImportSuccess(response: unknown): string {
  if (isPlainRecord(response)) {
    const name = typeof response.name === "string" && response.name.trim() ? response.name.trim() : null;
    const entryCount =
      typeof response.entriesImported === "number"
        ? response.entriesImported
        : typeof response.entryCount === "number"
          ? response.entryCount
          : null;
    if (name && entryCount !== null) {
      return `Imported "${name}" (${entryCount} ${entryCount === 1 ? "entry" : "entries"})`;
    }
    if (name) return `Imported "${name}"`;
    if (entryCount !== null) return `Imported ${entryCount} ${entryCount === 1 ? "entry" : "entries"}`;
  }
  return "Imported successfully";
}

export function ImportLorebookModal({ open, onClose }: ImportLorebookModalProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<ImportFileResult[]>([]);

  const handleClose = () => {
    setDragging(false);
    setImporting(false);
    setResults([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
    onClose();
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || importing) return;

    setImporting(true);
    const nextResults: ImportFileResult[] = [];
    let anySucceeded = false;

    for (const file of files) {
      try {
        const rawText = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          nextResults.push({
            filename: file.name,
            success: false,
            message: "Invalid JSON file.",
          });
          continue;
        }

        if (!isPlainRecord(parsed)) {
          nextResults.push({
            filename: file.name,
            success: false,
            message: "Expected a JSON object.",
          });
          continue;
        }

        const timestampOverrides = {
          createdAt: file.lastModified,
          updatedAt: file.lastModified,
        };

        const response = isMarinaraEnvelope(parsed)
          ? await importApi.marinara<unknown>({
              ...parsed,
              timestampOverrides,
            })
          : await importApi.stLorebook<unknown>({
              ...parsed,
              __filename: file.name.replace(/\.json$/i, ""),
              timestampOverrides,
            });

        anySucceeded = true;
        nextResults.push({
          filename: file.name,
          success: true,
          message: describeImportSuccess(response),
        });
      } catch (error) {
        nextResults.push({
          filename: file.name,
          success: false,
          message: toUserMessage(error, { fallback: "Couldn't import lorebook file." }),
        });
      }
    }

    if (anySucceeded) {
      void queryClient.invalidateQueries({ queryKey: lorebookKeys.all });
    }

    setResults(nextResults);
    setImporting(false);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      void processFiles(files);
    }
    event.target.value = "";
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = event.dataTransfer.files;
    if (files && files.length > 0) {
      void processFiles(files);
    }
  };

  const succeededCount = results.filter((item) => item.success).length;
  const failedCount = results.length - succeededCount;

  return (
    <Modal open={open} onClose={handleClose} title="Import Lorebook">
      <div className="flex flex-col gap-4">
        <input ref={fileInputRef} type="file" accept=".json" multiple onChange={handleFileChange} className="hidden" />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          disabled={importing}
          className={cn(
            "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
            dragging
              ? "border-[var(--primary)] bg-[var(--primary)]/10"
              : "border-[var(--border)] bg-[var(--secondary)]/40 hover:border-[var(--primary)]/60 hover:bg-[var(--secondary)]/70",
            importing && "cursor-wait opacity-70",
          )}
        >
          {importing ? (
            <Loader2 size="1.5rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
          ) : (
            <Upload size="1.5rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
          )}
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-medium text-[var(--foreground)]">
              {importing ? "Importing lorebooks…" : "Drop JSON lorebooks here or click to browse"}
            </span>
            <span className="text-[0.6875rem] text-[var(--muted-foreground)]">
              Supports SillyTavern World Info and De-Koi / Marinara JSON exports (multi-file supported)
            </span>
          </div>
        </button>

        {results.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <div
              role="status"
              className={cn(
                "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium",
                failedCount === 0
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : succeededCount === 0
                    ? "border-red-500/30 bg-red-500/10 text-red-400"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-300",
              )}
            >
              {failedCount === 0 ? (
                <CheckCircle2 size="0.875rem" className="shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle size="0.875rem" className="shrink-0" aria-hidden="true" />
              )}
              <span>
                {succeededCount} imported
                {failedCount > 0 ? `, ${failedCount} failed` : ""}
              </span>
            </div>

            <ul className="flex max-h-52 flex-col gap-1.5 overflow-y-auto pr-1">
              {results.map((result, index) => (
                <li
                  key={`${result.filename}-${index}`}
                  className="flex items-start gap-2 rounded-lg border border-[var(--border)]/60 bg-[var(--secondary)]/50 px-3 py-2"
                >
                  {result.success ? (
                    <FileJson size="0.875rem" className="mt-0.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <AlertCircle size="0.875rem" className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[var(--foreground)]">{result.filename}</p>
                    <p
                      className={cn(
                        "text-[0.6875rem]",
                        result.success ? "text-[var(--muted-foreground)]" : "text-red-400",
                      )}
                    >
                      {result.message}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            {results.length > 0 ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
