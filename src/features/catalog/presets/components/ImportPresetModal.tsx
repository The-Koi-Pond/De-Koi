import { useRef, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Download, FileJson, Loader2, XCircle } from "lucide-react";
import { importApi } from "../../../../shared/api/import-api";
import { Modal } from "../../../../shared/components/ui/Modal";

interface ImportPresetModalProps {
  open: boolean;
  onClose: () => void;
}

interface ImportFileResult {
  filename: string;
  success: boolean;
  message: string;
}

export function ImportPresetModal({ open, onClose }: ImportPresetModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [results, setResults] = useState<ImportFileResult[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const qc = useQueryClient();

  const reset = () => {
    setStatus("idle");
    setResults([]);
    setDragOver(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setStatus("loading");
    setResults([]);

    const nextResults: ImportFileResult[] = [];
    for (const file of files) {
      try {
        const text = await file.text();
        const json = JSON.parse(text) as Record<string, unknown>;
        const isMarinaraEnvelope =
          json.version === 1 && typeof json.type === "string" && json.type.startsWith("marinara_");
        const timestampOverrides = {
          createdAt: file.lastModified,
          updatedAt: file.lastModified,
        };

        const response = isMarinaraEnvelope
          ? await importApi.marinara<{ success: boolean; error?: string }>({
              ...json,
              timestampOverrides,
            })
          : await importApi.stPreset<{ success: boolean; error?: string }>({
              ...json,
              __filename: file.name.replace(/\.json$/i, ""),
              timestampOverrides,
            });

        nextResults.push({
          filename: file.name,
          success: response.success,
          message: response.success ? "Imported preset" : (response.error ?? "Import failed"),
        });
      } catch (error) {
        nextResults.push({
          filename: file.name,
          success: false,
          message: error instanceof Error ? error.message : "Failed to parse file",
        });
      }
    }

    setResults(nextResults);
    setStatus("done");
    if (nextResults.some((result) => result.success)) {
      qc.invalidateQueries();
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    void handleFiles(Array.from(event.dataTransfer.files));
  };

  const succeededCount = results.filter((result) => result.success).length;
  const failedCount = results.length - succeededCount;

  return (
    <Modal open={open} onClose={handleClose} title="Import Preset">
      <div className="flex flex-col gap-4">
        <div
          onDrop={handleDrop}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onClick={() => fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 transition-all ${
            dragOver
              ? "border-[var(--primary)] bg-[var(--primary)]/10"
              : "border-[var(--border)] hover:border-[var(--muted-foreground)] hover:bg-[var(--secondary)]/50"
          }`}
        >
          <Download size="2rem" className={dragOver ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"} />
          <p className="text-center text-sm font-medium">Drop one or more preset files here or click to browse</p>
          <span className="flex items-center gap-1 rounded-full bg-[var(--secondary)] px-2.5 py-1 text-xs text-[var(--muted-foreground)]">
            <FileJson size="0.75rem" aria-hidden="true" /> .json
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          multiple
          className="hidden"
          onChange={(event) => {
            void handleFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />

        {status === "loading" && (
          <div className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] p-3 text-xs">
            <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" /> Importing...
          </div>
        )}

        {status === "done" && results.length > 0 && (
          <div className="flex flex-col gap-2">
            <div
              className={`flex items-center gap-2 rounded-lg p-3 text-xs ${
                succeededCount > 0
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-[var(--destructive)]/10 text-[var(--destructive)]"
              }`}
            >
              {succeededCount > 0 ? <CheckCircle size="0.875rem" /> : <XCircle size="0.875rem" />}
              {succeededCount} succeeded, {failedCount} failed
            </div>
            <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--border)]">
              {results.map((result, index) => (
                <div
                  key={`${result.filename}-${index}`}
                  className="flex items-start gap-2 border-b border-[var(--border)] px-3 py-2 text-xs last:border-b-0"
                >
                  {result.success ? (
                    <CheckCircle size="0.8125rem" className="mt-0.5 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle size="0.8125rem" className="mt-0.5 shrink-0 text-[var(--destructive)]" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium">{result.filename}</div>
                    <div className="text-[var(--muted-foreground)]">{result.message}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
