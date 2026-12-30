import { useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { offerCardLintReview } from "../../../../catalog/characters";
import {
  CHARACTER_IMPORT_SIZE_ERROR,
  CHAT_IMPORT_SIZE_ERROR,
  MAX_CHARACTER_IMPORT_UPLOAD_BYTES,
} from "../../../../../shared/api/file-payload";
import { importApi } from "../../../../../shared/api/import-api";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { inspectCharacterFilesForEmbeddedLorebooks } from "../../../../../shared/lib/character-import";
import { toUserMessage } from "../../../../../shared/lib/error-message";

type ImportResultData = {
  success?: boolean;
  error?: string;
  chatId?: string;
  character?: unknown;
  characterId?: string | null;
};

interface ImportButtonProps {
  label: string;
  accept: string;
  endpoint: string;
  mode?: "file" | "json" | "auto";
  onImported?: (data: ImportResultData) => void;
}

function stripJsonExtension(filename: string): string {
  return filename.replace(/\.json$/i, "").trim();
}

async function readJsonObjectFile(file: File): Promise<Record<string, unknown>> {
  const text = await file.text();
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SyntaxError("Expected a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

export function ImportButton({ label, accept, endpoint, mode = "file", onImported }: ImportButtonProps) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (!file || importing) return;

    const isCharacterImport = endpoint === "/import/st-character";
    if (isCharacterImport && file.size > MAX_CHARACTER_IMPORT_UPLOAD_BYTES) {
      toast.error(CHARACTER_IMPORT_SIZE_ERROR);
      return;
    }

    const effectiveMode = mode === "auto" ? (file.name.toLowerCase().endsWith(".json") ? "json" : "file") : mode;

    setImporting(true);
    try {
      let data: ImportResultData;

      if (isCharacterImport) {
        let importEmbeddedLorebook = true;
        const embeddedMatches = await inspectCharacterFilesForEmbeddedLorebooks([file]);
        if (embeddedMatches.length > 0) {
          const match = embeddedMatches[0]!;
          const characterName = match.name?.trim() || file.name.replace(/\.[^.]+$/, "") || "This character";
          const entryCount = match.embeddedLorebookEntries;
          importEmbeddedLorebook = await showConfirmDialog({
            title: "Import Embedded Lorebook",
            message: `${characterName} includes an embedded lorebook with ${entryCount} entr${entryCount === 1 ? "y" : "ies"}.\n\nImport it as a standalone De-Koi lorebook too?`,
            confirmLabel: "Import Lorebook",
            cancelLabel: "Skip Lorebook",
          });
        }

        if (effectiveMode === "json") {
          const payload = await readJsonObjectFile(file);
          data = await importApi.stCharacterJson<ImportResultData>({
            ...payload,
            importEmbeddedLorebook,
          });
        } else {
          data = await importApi.stCharacterFile<ImportResultData>({
            file,
            fields: { importEmbeddedLorebook },
          });
        }
      } else if (endpoint === "/import/st-chat") {
        data = await importApi.stChat<ImportResultData>(file);
      } else if (endpoint === "/import/st-preset") {
        const payload = await readJsonObjectFile(file);
        const fallbackName = stripJsonExtension(file.name);
        data = await importApi.stPreset<ImportResultData>({
          ...payload,
          ...(fallbackName ? { __filename: fallbackName } : {}),
        });
      } else if (endpoint === "/import/st-lorebook") {
        const payload = await readJsonObjectFile(file);
        const fallbackName = stripJsonExtension(file.name);
        data = await importApi.stLorebook<ImportResultData>({
          ...payload,
          ...(fallbackName ? { __filename: fallbackName } : {}),
        });
      } else {
        throw new Error(`Unsupported import endpoint: ${endpoint}`);
      }

      if (data?.success === false) {
        toast.error(data.error?.trim() || `${label} failed.`);
        return;
      }

      void qc.invalidateQueries();
      toast.success(`${label} complete.`);
      if (isCharacterImport) {
        void offerCardLintReview(data);
      }
      onImported?.(data);
    } catch (error) {
      if (error instanceof SyntaxError) {
        toast.error("Invalid JSON file. Check the file format and try again.");
      } else if (
        error instanceof Error &&
        (error.message === CHARACTER_IMPORT_SIZE_ERROR || error.message === CHAT_IMPORT_SIZE_ERROR)
      ) {
        toast.error(error.message);
      } else {
        toast.error(toUserMessage(error, { fallback: `${label} failed. Try again.` }));
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="min-w-0">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        disabled={importing}
        onChange={(event) => void handleFileChange(event)}
        className="hidden"
      />
      <button
        type="button"
        disabled={importing}
        onClick={() => inputRef.current?.click()}
        className="flex w-full min-w-0 items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/45 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--secondary)]/75 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {importing ? (
          <Loader2 size="0.875rem" className="shrink-0 animate-spin" aria-hidden />
        ) : (
          <Upload size="0.875rem" className="shrink-0" aria-hidden />
        )}
        <span className="truncate">{importing ? "Importing…" : label}</span>
      </button>
    </div>
  );
}
