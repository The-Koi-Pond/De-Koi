import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Wand2 } from "lucide-react";
import type { Lorebook } from "../../../../../../engine/contracts/types/lorebook";
import { generateLorebookMaker } from "../../../../../../engine/generation/makers";
import { llmApi } from "../../../../../../shared/api/llm-api";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { DekiWorkingWindow } from "../../../../../../shared/components/ui/DekiWorkingWindow";
import { Modal } from "../../../../../../shared/components/ui/Modal";
import { filterLanguageGenerationConnections } from "../../../../../../shared/lib/connection-filters";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { useConnections, type ConnectionSummary } from "../../../../connections";
import { lorebookKeys, useCreateLorebook, useLorebooks } from "../../../hooks/use-lorebooks";
import { LorebookMakerPreview } from "./LorebookMakerPreview";
import {
  buildValidatedLorebookEntry,
  clampEntryCount,
  DEFAULT_ENTRY_COUNT,
  MAX_ENTRY_COUNT,
  MIN_ENTRY_COUNT,
  NEW_LOREBOOK_TARGET,
  normalizeLorebookCategory,
  parseGeneratedLorebookPayload,
  type BatchProgress,
  type GeneratedLorebookPayload,
} from "./lorebook-maker-helpers";

const EMPTY_LOREBOOKS: Lorebook[] = [];

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error || (typeof error === "object" && error !== null)) &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

interface LorebookMakerModalProps {
  open: boolean;
  onClose: () => void;
}

export function LorebookMakerModal({ open, onClose }: LorebookMakerModalProps) {
  const qc = useQueryClient();
  const openLorebookDetail = useUIStore((s) => s.openLorebookDetail);
  const enableStreaming = useUIStore((s) => s.enableStreaming);

  const { data: connectionsData } = useConnections();
  const connections = useMemo(
    () => filterLanguageGenerationConnections(connectionsData) as ConnectionSummary[],
    [connectionsData],
  );
  const { data: lorebooksData } = useLorebooks();
  const lorebooks = lorebooksData ?? EMPTY_LOREBOOKS;
  const createLorebook = useCreateLorebook();

  const [prompt, setPrompt] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [targetLorebookId, setTargetLorebookId] = useState(NEW_LOREBOOK_TARGET);
  const [entryCount, setEntryCount] = useState(DEFAULT_ENTRY_COUNT);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [generated, setGenerated] = useState<GeneratedLorebookPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const connectionSelectId = useId();
  const targetLorebookSelectId = useId();
  const entryCountInputId = useId();
  const promptInputId = useId();

  const effectiveConnectionId =
    selectedConnectionId && connections.some((c) => c.id === selectedConnectionId)
      ? selectedConnectionId
      : (connections[0]?.id ?? "");

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const handleClose = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onClose();
  };

  const handleGenerate = async () => {
    if (!prompt.trim() || !effectiveConnectionId) return;

    setStreaming(true);
    setStreamText("");
    setGenerated(null);
    setError(null);
    setSaved(false);
    setBatchProgress(null);

    const abort = new AbortController();
    abortRef.current = abort;

    let fullText = "";
    let parsedPayload: GeneratedLorebookPayload | null = null;
    let streamError: string | null = null;

    try {
      const stream = generateLorebookMaker(
        { llm: llmApi, storage: storageApi },
        {
          prompt,
          connectionId: effectiveConnectionId,
          entryCount,
          streaming: enableStreaming,
          ...(targetLorebookId !== NEW_LOREBOOK_TARGET ? { lorebookId: targetLorebookId } : {}),
        },
        abort.signal,
      );

      for await (const event of stream) {
        switch (event.type) {
          case "token":
            fullText += event.data;
            setStreamText(fullText);
            break;
          case "batch_start":
            setBatchProgress({
              batch: event.data.batch,
              totalBatches: event.data.totalBatches,
              entriesSoFar: event.data.entriesSoFar,
            });
            if (event.data.batch > 1) {
              fullText += `\n\n── Batch ${event.data.batch}/${event.data.totalBatches} ──\n\n`;
              setStreamText(fullText);
            }
            break;
          case "batch_done":
            setBatchProgress({
              batch: event.data.batch,
              totalBatches: event.data.totalBatches,
              entriesSoFar: event.data.totalEntriesSoFar,
            });
            break;
          case "batch_warning":
            setError(event.data.message);
            break;
          case "saved":
            setSaved(true);
            void qc.invalidateQueries({ queryKey: lorebookKeys.all });
            break;
          case "done":
            parsedPayload = parseGeneratedLorebookPayload(event.data, fullText);
            break;
          case "error":
            streamError = event.data;
            setError(event.data);
            break;
        }
      }

      if (parsedPayload) {
        setGenerated(parsedPayload);
        if (targetLorebookId !== NEW_LOREBOOK_TARGET) {
          setSaved(true);
        }
      } else if (!streamError) {
        setError("Generated text wasn't valid JSON. You can try again.");
      }
    } catch (err) {
      if (!isAbortError(err)) {
        setError(toUserMessage(err, { fallback: "Generation failed. Try again." }));
      }
    } finally {
      setStreaming(false);
      setBatchProgress(null);
      abortRef.current = null;
    }
  };

  const handleSaveNewLorebook = async () => {
    if (!generated) return;

    setSaving(true);
    setError(null);

    try {
      const category = normalizeLorebookCategory(generated.category);
      const created = await createLorebook.mutateAsync({
        name: generated.lorebook_name || "AI Generated Lorebook",
        description: generated.lorebook_description || "",
        category,
        generatedBy: "lorebook-maker",
      });

      const lbId = created?.id;
      if (lbId && generated.entries?.length) {
        const validatedEntries = generated.entries.map((entry) => buildValidatedLorebookEntry(lbId, entry));
        await Promise.all(validatedEntries.map((entry) => storageApi.create("lorebook-entries", entry)));
        await qc.invalidateQueries({ queryKey: lorebookKeys.entries(lbId) });
      }

      setSaved(true);
      onClose();
      setPrompt("");
      setStreamText("");
      setGenerated(null);
      setError(null);
      setSaved(false);
      if (lbId) {
        openLorebookDetail(lbId);
      }
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't save lorebook. Try again." }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="✦ AI Lorebook Maker" width="max-w-lg">
      <DekiWorkingWindow visible={streaming || saving} />

      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={connectionSelectId} className="text-xs font-medium text-[var(--muted-foreground)]">
              API Connection
            </label>
            <div className="relative">
              <select
                id={connectionSelectId}
                value={effectiveConnectionId}
                onChange={(e) => setSelectedConnectionId(e.target.value)}
                disabled={streaming || connections.length === 0}
                className="w-full appearance-none rounded-lg bg-[var(--secondary)] py-2 pl-3 pr-8 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
              >
                {connections.length === 0 ? (
                  <option value="">No connections available</option>
                ) : (
                  connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.model ?? ""})
                    </option>
                  ))
                )}
              </select>
              <ChevronDown
                size="0.875rem"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={targetLorebookSelectId} className="text-xs font-medium text-[var(--muted-foreground)]">
              Target Lorebook
            </label>
            <div className="relative">
              <select
                id={targetLorebookSelectId}
                value={targetLorebookId}
                onChange={(e) => setTargetLorebookId(e.target.value)}
                disabled={streaming}
                className="w-full appearance-none rounded-lg bg-[var(--secondary)] py-2 pl-3 pr-8 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
              >
                <option value={NEW_LOREBOOK_TARGET}>✦ Create new lorebook</option>
                {lorebooks.map((lb) => (
                  <option key={lb.id} value={lb.id}>
                    {lb.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                size="0.875rem"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[5.5rem_1fr]">
          <div className="flex flex-col gap-1">
            <label htmlFor={entryCountInputId} className="text-xs font-medium text-[var(--muted-foreground)]">
              Entries
            </label>
            <input
              id={entryCountInputId}
              type="number"
              min={MIN_ENTRY_COUNT}
              max={MAX_ENTRY_COUNT}
              value={entryCount}
              onChange={(e) => setEntryCount(clampEntryCount(e.target.value))}
              disabled={streaming}
              className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={promptInputId} className="text-xs font-medium text-[var(--muted-foreground)]">
              World / Topic
            </label>
            <textarea
              id={promptInputId}
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={streaming}
              placeholder="Describe the world, factions, magic system, locations, or characters to generate entries for..."
              className="w-full resize-none rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={streaming || !prompt.trim() || !effectiveConnectionId}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {streaming ? (
            <>
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Generating…</span>
            </>
          ) : (
            <>
              <Wand2 size="0.875rem" aria-hidden="true" />
              <span>Generate Lorebook</span>
            </>
          )}
        </button>

        <LorebookMakerPreview
          streaming={streaming}
          streamText={streamText}
          batchProgress={batchProgress}
          error={error}
          generated={generated}
          targetLorebookId={targetLorebookId}
          saved={saved}
          saving={saving}
          onSaveNewLorebook={() => void handleSaveNewLorebook()}
        />
      </div>
    </Modal>
  );
}
