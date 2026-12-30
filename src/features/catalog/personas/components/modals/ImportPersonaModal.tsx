import { useRef, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Download, FileJson, Loader2, XCircle } from "lucide-react";
import { importApi } from "../../../../../shared/api/import-api";
import { storageApi } from "../../../../../shared/api/storage-api";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { invalidatePersonaCollectionQueries } from "../../hooks/use-personas";
import { normalizePersonaTags } from "../../lib/persona-tags";

interface ImportPersonaModalProps {
  open: boolean;
  onClose: () => void;
}

interface ImportFileResult {
  filename: string;
  success: boolean;
  message: string;
}

async function isZipArchive(file: File): Promise<boolean> {
  if (file.size < 2) return false;
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return header[0] === 0x50 && header[1] === 0x4b;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeJsonObjectOrArray(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  return value;
}

function normalizeDirectPersonaPayload(json: Record<string, unknown>, filename: string): Record<string, unknown> {
  const fallbackName = filename.replace(/\.(json|marinara)$/i, "").trim() || "Imported Persona";
  const name = asString(json.name).trim() || fallbackName;

  const rawTags = typeof json.tags === "string" ? normalizeJsonObjectOrArray(json.tags) : json.tags;
  const rawAvatarCrop = json.avatarCrop;
  const avatarCrop =
    typeof rawAvatarCrop === "string"
      ? rawAvatarCrop
      : rawAvatarCrop && typeof rawAvatarCrop === "object"
        ? JSON.stringify(rawAvatarCrop)
        : null;

  const personaStats = normalizeJsonObjectOrArray(json.personaStats);
  const altDescriptions = normalizeJsonObjectOrArray(json.altDescriptions);
  const trackerCardColors =
    typeof json.trackerCardColors === "string"
      ? json.trackerCardColors
      : json.trackerCardColors && typeof json.trackerCardColors === "object"
        ? JSON.stringify(json.trackerCardColors)
        : undefined;

  return {
    name,
    comment: asString(json.comment),
    description: asString(json.description),
    personality: asString(json.personality),
    scenario: asString(json.scenario),
    backstory: asString(json.backstory),
    appearance: asString(json.appearance),
    nameColor: asString(json.nameColor),
    dialogueColor: asString(json.dialogueColor),
    boxColor: asString(json.boxColor),
    avatarCrop,
    ...(personaStats && typeof personaStats === "object" ? { personaStats } : {}),
    ...(Array.isArray(altDescriptions) ? { altDescriptions } : {}),
    ...(trackerCardColors !== undefined ? { trackerCardColors } : {}),
    tags: normalizePersonaTags(rawTags),
  };
}

export function ImportPersonaModal({ open, onClose }: ImportPersonaModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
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
      const timestamps = {
        createdAt: file.lastModified,
        updatedAt: file.lastModified,
      };

      try {
        if (await isZipArchive(file)) {
          const data = await importApi.marinaraFile<{ success: boolean; name?: string; error?: string }>({
            file,
            fields: {
              timestampOverrides: JSON.stringify(timestamps),
            },
          });
          nextResults.push({
            filename: file.name,
            success: data.success,
            message: data.success ? `Imported "${data.name ?? file.name}"` : (data.error ?? "Import failed"),
          });
          continue;
        }

        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("File must contain a valid JSON object.");
        }
        const json = parsed as Record<string, unknown>;

        const isMarinaraEnvelope =
          json.version === 1 && typeof json.type === "string" && json.type.startsWith("marinara_");

        if (isMarinaraEnvelope) {
          const data = await importApi.marinara<{ success: boolean; name?: string; error?: string }>({
            ...json,
            timestampOverrides: timestamps,
          });
          nextResults.push({
            filename: file.name,
            success: data.success,
            message: data.success ? `Imported "${data.name ?? file.name}"` : (data.error ?? "Import failed"),
          });
        } else {
          const payload = normalizeDirectPersonaPayload(json, file.name);
          await storageApi.create("personas", payload);
          nextResults.push({
            filename: file.name,
            success: true,
            message: `Imported "${String(payload.name)}"`,
          });
        }
      } catch (error) {
        nextResults.push({
          filename: file.name,
          success: false,
          message: toUserMessage(error, {
            fallback: error instanceof Error && error.message.trim() ? error.message : "Failed to import file",
          }),
        });
      }
    }

    setResults(nextResults);
    setStatus("done");
    if (nextResults.some((result) => result.success)) {
      invalidatePersonaCollectionQueries(qc);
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
    <Modal open={open} onClose={handleClose} title="Import Persona">
      <div className="flex flex-col gap-4">
        <div
          onDrop={handleDrop}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onClick={() => fileRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition-all ${
            dragOver
              ? "border-[var(--primary)] bg-[var(--primary)]/10"
              : "border-[var(--border)] hover:border-[var(--muted-foreground)] hover:bg-[var(--secondary)]/50"
          }`}
        >
          <Download
            size="2rem"
            className={dragOver ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"}
            aria-hidden="true"
          />
          <p className="text-sm font-medium">Drop one or more persona files here or click to browse</p>
          <span className="flex items-center gap-1 rounded-full bg-[var(--secondary)] px-2.5 py-1 text-xs text-[var(--muted-foreground)]">
            <FileJson size="0.75rem" aria-hidden="true" /> .json, .marinara
          </span>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".json,.marinara"
          multiple
          className="hidden"
          onChange={(event) => {
            void handleFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />

        {status === "loading" && (
          <div className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] p-3 text-xs">
            <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
            Importing…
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
              {succeededCount > 0 ? (
                <CheckCircle size="0.875rem" aria-hidden="true" />
              ) : (
                <XCircle size="0.875rem" aria-hidden="true" />
              )}
              <span>
                {succeededCount} succeeded, {failedCount} failed
              </span>
            </div>

            <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--border)]">
              {results.map((result, index) => (
                <div
                  key={`${result.filename}-${index}`}
                  className="flex items-start gap-2 border-b border-[var(--border)] px-3 py-2 text-xs last:border-b-0"
                >
                  {result.success ? (
                    <CheckCircle size="0.8125rem" className="mt-0.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <XCircle
                      size="0.8125rem"
                      className="mt-0.5 shrink-0 text-[var(--destructive)]"
                      aria-hidden="true"
                    />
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
