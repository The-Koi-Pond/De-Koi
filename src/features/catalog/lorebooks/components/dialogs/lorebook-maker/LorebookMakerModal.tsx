import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";

import { generateLorebookMaker } from "../../../../../../engine/generation/makers";
import { llmApi } from "../../../../../../shared/api/llm-api";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { DekiWorkingWindow } from "../../../../../../shared/components/ui/DekiWorkingWindow";
import { Modal } from "../../../../../../shared/components/ui/Modal";
import { filterLanguageGenerationConnections } from "../../../../../../shared/lib/connection-filters";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { useConnections } from "../../../../connections";
import { lorebookKeys, useCreateLorebook, useLorebooks } from "../../../hooks/use-lorebooks";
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
import { LorebookMakerPreview } from "./LorebookMakerPreview";

interface LorebookMakerModalProps {
  open: boolean;
  onClose: () => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function LorebookMakerModal({ open, onClose }: LorebookMakerModalProps) {
  const queryClient = useQueryClient();
  const { data: connectionsData } = useConnections();
  const { data: lorebooksData } = useLorebooks();
  const createLorebook = useCreateLorebook();
  const openLorebookDetail = useUIStore((state) => state.openLorebookDetail);
  const enableStreaming = useUIStore((state) => state.enableStreaming);

  const connectionSelectId = useId();
  const targetSelectId = useId();
  const entriesInputId = useId();
  const promptInputId = useId();

  const connections = useMemo(() => filterLanguageGenerationConnections(connectionsData), [connectionsData]);
  const lorebooks = useMemo(() => lorebooksData ?? [], [lorebooksData]);

  const [connectionId, setConnectionId] = useState("");
  const [targetLorebookId, setTargetLorebookId] = useState<string>(NEW_LOREBOOK_TARGET);
  const [entryCount, setEntryCount] = useState<number>(DEFAULT_ENTRY_COUNT);
  const [prompt, setPrompt] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<GeneratedLorebookPayload | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const effectiveConnectionId = connections.some((conn) => conn.id === connectionId)
    ? connectionId
    : (connections[0]?.id ?? "");

  const resetLocalState = () => {
    setPrompt("");
    setStreamText("");
    setBatchProgress(null);
    setError(null);
    setGenerated(null);
    setSaved(false);
    setTargetLorebookId(NEW_LOREBOOK_TARGET);
    setEntryCount(DEFAULT_ENTRY_COUNT);
  };

  const handleClose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setBatchProgress(null);
    onClose();
  };

  const handleGenerate = async () => {
    if (streaming || saving || !prompt.trim() || !effectiveConnectionId) return;

    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    setStreaming(true);
    setStreamText("");
    setBatchProgress(null);
    setError(null);
    setGenerated(null);
    setSaved(false);

    let fullText = "";
    let parsedPayload: GeneratedLorebookPayload | null = null;
    let streamError = false;

    try {
      const events = generateLorebookMaker(
        { llm: llmApi, storage: storageApi },
        {
          prompt: prompt.trim(),
          connectionId: effectiveConnectionId,
          entryCount,
          streaming: enableStreaming,
          ...(targetLorebookId !== NEW_LOREBOOK_TARGET ? { lorebookId: targetLorebookId } : {}),
        },
        abort.signal,
      );

      for await (const event of events) {
        if (abort.signal.aborted) break;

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
            void queryClient.invalidateQueries({ queryKey: lorebookKeys.all });
            break;
          case "done":
            parsedPayload = parseGeneratedLorebookPayload(event.data, fullText);
            break;
          case "error":
            streamError = true;
            setError(event.data || "Generation failed.");
            break;
        }
      }

      if (!abort.signal.aborted) {
        if (parsedPayload) {
          setGenerated(parsedPayload);
          if (targetLorebookId !== NEW_LOREBOOK_TARGET) {
            setSaved(true);
          }
        } else if (!streamError) {
          setError("Generated text wasn't valid JSON. You can try again.");
        }
      }
    } catch (err) {
      if (!abort.signal.aborted && !isAbortError(err)) {
        setError(toUserMessage(err, { fallback: "Couldn't generate lorebook. Try again." }));
      }
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
      }
      setStreaming(false);
      setBatchProgress(null);
    }
  };

  const handleSaveNewLorebook = async () => {
    if (!generated || saving) return;

    setSaving(true);
    setError(null);
    try {
      const created = await createLorebook.mutateAsync({
        name: generated.lorebook_name || "AI Generated Lorebook",
        description: generated.lorebook_description || "",
        category: normalizeLorebookCategory(generated.category),
        generatedBy: "lorebook-maker",
      });
      const lbId = created.id;
      const entries = generated.entries ?? [];
      await Promise.all(
        entries.map((entry) => storageApi.create("lorebook-entries", buildValidatedLorebookEntry(lbId, entry))),
      );
      await queryClient.invalidateQueries({ queryKey: lorebookKeys.entries(lbId) });
      onClose();
      resetLocalState();
      openLorebookDetail(lbId);
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't save generated lorebook. Try again." }));
    } finally {
      setSaving(false);
    }
  };

  const canGenerate = !streaming && !saving && prompt.trim().length > 0 && effectiveConnectionId.length > 0;

  return (
    <>
      <Modal open={open} onClose={handleClose} title="✦ AI Lorebook Maker" width="max-w-lg">
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={connectionSelectId} className="text-xs font-medium text-[var(--foreground)]">
                API Connection
              </label>
              <select
                id={connectionSelectId}
                value={effectiveConnectionId}
                onChange={(event) => setConnectionId(event.target.value)}
                disabled={streaming || connections.length === 0}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50"
              >
                {connections.length === 0 ? (
                  <option value="">No language connections</option>
                ) : (
                  connections.map((conn) => (
                    <option key={conn.id} value={conn.id}>
                      {conn.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={entriesInputId} className="text-xs font-medium text-[var(--foreground)]">
                Entries
              </label>
              <input
                id={entriesInputId}
                type="number"
                min={MIN_ENTRY_COUNT}
                max={MAX_ENTRY_COUNT}
                value={entryCount}
                disabled={streaming}
                onChange={(event) => setEntryCount(clampEntryCount(event.target.value))}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={targetSelectId} className="text-xs font-medium text-[var(--foreground)]">
              Target Lorebook
            </label>
            <select
              id={targetSelectId}
              value={targetLorebookId}
              onChange={(event) => setTargetLorebookId(event.target.value)}
              disabled={streaming}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50"
            >
              <option value={NEW_LOREBOOK_TARGET}>✦ Create new lorebook</option>
              {lorebooks.map((lorebook) => (
                <option key={lorebook.id} value={lorebook.id}>
                  {lorebook.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={promptInputId} className="text-xs font-medium text-[var(--foreground)]">
              World / Topic
            </label>
            <textarea
              id={promptInputId}
              rows={3}
              value={prompt}
              disabled={streaming}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Describe the setting, factions, locations, magic rules, or history you want generated…"
              className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50"
            />
          </div>

          <button
            type="button"
            disabled={!canGenerate}
            onClick={() => void handleGenerate()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {streaming ? (
              <>
                <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
                <span>Generating…</span>
              </>
            ) : (
              <>
                <Sparkles size="0.875rem" aria-hidden="true" />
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

      <DekiWorkingWindow visible={streaming || saving} />
    </>
  );
}
