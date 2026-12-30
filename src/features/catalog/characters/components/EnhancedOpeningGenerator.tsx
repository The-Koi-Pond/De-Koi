import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import { connectionCatalogApi } from "../../../../shared/api/connection-catalog-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { Modal } from "../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../shared/lib/error-message";
import {
  captureEnhancedOpeningRequest,
  generateEnhancedOpening,
  validateEnhancedOpeningCandidate,
  type EnhancedOpeningAgencyGuidance,
  type EnhancedOpeningCandidate,
  type EnhancedOpeningReasonTag,
  type EnhancedOpeningRequest,
  type EnhancedOpeningTargetLength,
  type SaveEnhancedOpeningAlternateInput,
} from "../lib/enhanced-opening-generation";

interface EnhancedOpeningGeneratorProps {
  data: CharacterData;
  comment?: string | null;
  onSaveAlternate: (input: SaveEnhancedOpeningAlternateInput) => Promise<void>;
}

interface OpeningPreviewState {
  request: EnhancedOpeningRequest;
  candidate: EnhancedOpeningCandidate;
  reasonTags: EnhancedOpeningReasonTag[];
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");
}

function readGenerationError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return toUserMessage(error, { fallback: "Couldn't generate an improved alternate opening. Try again." });
}

export function EnhancedOpeningGenerator({ data, comment, onSaveAlternate }: EnhancedOpeningGeneratorProps) {
  const [hasTextConnection, setHasTextConnection] = useState<boolean | null>(null);
  const [agencyGuidance, setAgencyGuidance] = useState<EnhancedOpeningAgencyGuidance>("strict");
  const [targetLength, setTargetLength] = useState<EnhancedOpeningTargetLength>("similar");
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preview, setPreview] = useState<OpeningPreviewState | null>(null);
  const [editedCandidate, setEditedCandidate] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void connectionCatalogApi
      .listAvailable()
      .then((connections) => {
        if (!active) return;
        setHasTextConnection(connectionCatalogApi.selectDefaultTextConnectionId(connections) !== null);
      })
      .catch(() => {
        if (!active) return;
        setHasTextConnection(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const currentFingerprint = useMemo(() => {
    if (!preview) return null;
    try {
      return captureEnhancedOpeningRequest({
        data,
        comment,
        agencyGuidance: preview.request.agencyGuidance,
        targetLength: preview.request.targetLength,
      }).sourceFingerprint;
    } catch {
      return null;
    }
  }, [comment, data, preview]);

  const isStale = preview !== null && currentFingerprint !== preview.request.sourceFingerprint;

  const liveValidation = useMemo(() => {
    if (!preview) return { candidate: null as EnhancedOpeningCandidate | null, error: null as string | null };
    try {
      const validated = validateEnhancedOpeningCandidate(
        preview.request,
        editedCandidate,
        data.alternate_greetings.map((greeting) => greeting.trim()).filter(Boolean),
      );
      return { candidate: validated, error: null };
    } catch (error) {
      return {
        candidate: null,
        error: error instanceof Error && error.message.trim() ? error.message.trim() : "Candidate is invalid.",
      };
    }
  }, [data.alternate_greetings, editedCandidate, preview]);

  const runGeneration = async (requestToRun: EnhancedOpeningRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setGenerationError(null);
    setSaveError(null);

    try {
      const connectionId = await connectionCatalogApi.resolveDefaultTextConnectionId();
      const candidate = await generateEnhancedOpening({
        request: requestToRun,
        connectionId,
        llm: llmApi,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setPreview({ request: requestToRun, candidate, reasonTags: candidate.reasonTags });
      setEditedCandidate(candidate.text);
    } catch (error) {
      if (isAbortError(error)) return;
      setGenerationError(readGenerationError(error));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setGenerating(false);
    }
  };

  const handleGenerateFromCurrent = async () => {
    if (generating || saving) return;
    setGenerationError(null);
    try {
      const request = captureEnhancedOpeningRequest({
        data,
        comment,
        agencyGuidance,
        targetLength,
      });
      await runGeneration(request);
    } catch (error) {
      setGenerationError(readGenerationError(error));
    }
  };

  const handleRetrySameSnapshot = async () => {
    if (!preview || generating || saving) return;
    await runGeneration(preview.request);
  };

  const handleSave = async () => {
    if (!preview || isStale || liveValidation.error || !liveValidation.candidate || saving || generating) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveAlternate({
        candidate: liveValidation.candidate.text,
        sourceFingerprint: preview.request.sourceFingerprint,
        agencyGuidance: preview.request.agencyGuidance,
        targetLength: preview.request.targetLength,
      });
      setPreview(null);
      setEditedCandidate("");
      toast.success("Saved alternate greeting.");
    } catch (error) {
      setSaveError(toUserMessage(error, { fallback: "Couldn't save the alternate greeting. Try again." }));
    } finally {
      setSaving(false);
    }
  };

  const hasFirstMessage = data.first_mes.trim().length > 0;
  const canGenerate = hasTextConnection === true && hasFirstMessage && !generating && !saving;

  return (
    <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Enhanced Alternate Opening</h3>
          <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
            Draft an improved alternate greeting side-by-side without replacing your original first message.
          </p>
        </div>

        <button
          type="button"
          aria-label="Generate improved alternate opening"
          disabled={!canGenerate}
          onClick={() => void handleGenerateFromCurrent()}
          className="de-koi-control-target inline-flex items-center gap-1.5 rounded-xl border border-[var(--primary)]/35 bg-[var(--primary)]/10 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/20 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {generating ? (
            <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles size="0.8125rem" aria-hidden="true" />
          )}
          <span>{generating ? "Generating…" : "Opening workshop"}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[0.6875rem] text-[var(--muted-foreground)]">
          <span>User agency</span>
          <select
            aria-label="Agency guidance"
            value={agencyGuidance}
            disabled={generating || saving}
            onChange={(event) => setAgencyGuidance(event.target.value as EnhancedOpeningAgencyGuidance)}
            className="de-koi-control-target rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
          >
            <option value="strict">Strict (never write user actions)</option>
            <option value="preserve">Preserve open choices</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[0.6875rem] text-[var(--muted-foreground)]">
          <span>Target length</span>
          <select
            aria-label="Target length"
            value={targetLength}
            disabled={generating || saving}
            onChange={(event) => setTargetLength(event.target.value as EnhancedOpeningTargetLength)}
            className="de-koi-control-target rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
          >
            <option value="similar">Similar length</option>
            <option value="shorter">Shorter</option>
          </select>
        </label>
      </div>

      {hasTextConnection === false && (
        <p className="text-xs text-[var(--muted-foreground)]">
          Add a text connection in Settings to generate an improved alternate opening.
        </p>
      )}

      {generationError && !preview && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]"
        >
          <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{generationError}</span>
        </div>
      )}

      <Modal
        open={preview !== null}
        onClose={() => {
          if (!saving) {
            abortRef.current?.abort();
            setPreview(null);
            setSaveError(null);
            setGenerationError(null);
          }
        }}
        title="Opening workshop"
        width="max-w-5xl"
      >
        {preview && (
          <div className="space-y-4">
            {isStale && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>The character changed after this preview was generated. Regenerate before saving.</span>
                </div>
                <button
                  type="button"
                  disabled={generating || saving}
                  onClick={() => void handleGenerateFromCurrent()}
                  className="de-koi-control-target inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold transition-colors hover:bg-amber-500/25 disabled:opacity-45"
                >
                  {generating ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Regenerate from current</span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {(liveValidation.candidate?.reasonTags ?? preview.reasonTags).map((tag: EnhancedOpeningReasonTag) => (
                <span
                  key={tag}
                  className="rounded-full border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-2.5 py-0.5 text-[0.6875rem] font-medium text-[var(--primary)]"
                >
                  {tag}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold text-[var(--foreground)]">Original</h3>
                <div className="min-h-48 whitespace-pre-wrap break-words rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3 text-xs leading-relaxed text-[var(--foreground)]">
                  {preview.request.sourceGreeting}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="enhanced-opening-candidate" className="text-xs font-semibold text-[var(--foreground)]">
                  Candidate
                </label>
                <textarea
                  id="enhanced-opening-candidate"
                  rows={10}
                  value={editedCandidate}
                  disabled={generating || saving}
                  onChange={(event) => {
                    setEditedCandidate(event.target.value);
                    setSaveError(null);
                  }}
                  className="min-h-48 w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--primary)] disabled:opacity-60"
                />
              </div>
            </div>

            {(liveValidation.candidate?.warnings ?? preview.candidate.warnings).length > 0 && (
              <div className="space-y-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                {(liveValidation.candidate?.warnings ?? preview.candidate.warnings).map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            )}

            {(generationError || liveValidation.error || saveError) && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2.5 text-xs text-[var(--destructive)]"
              >
                <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{saveError || liveValidation.error || generationError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={generating || saving}
                  onClick={() => void handleRetrySameSnapshot()}
                  className="de-koi-control-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
                >
                  {generating ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Retry</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    abortRef.current?.abort();
                    setPreview(null);
                    setSaveError(null);
                    setGenerationError(null);
                  }}
                  className="de-koi-control-target rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-45"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    isStale || Boolean(liveValidation.error) || !liveValidation.candidate || saving || generating
                  }
                  onClick={() => void handleSave()}
                  className="de-koi-control-target inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {saving ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Check size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Save as alternate</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
