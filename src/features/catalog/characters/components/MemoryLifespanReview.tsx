import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Clock, Loader2 } from "lucide-react";

import type { CanonicalMemoryPatch, CanonicalMemoryRecord } from "../../../../engine/contracts/types/memory";
import { expiredMemoryPayload, isLifespanReviewable } from "../../../../engine/entities/memory-lifespan";
import {
  proposeMemoryLifespans,
  type MemoryLifespanProposal,
} from "../../../../engine/generation/memory-lifespan-review";
import { llmApi } from "../../../../shared/api/llm-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { toUserMessage } from "../../../../shared/lib/error-message";

interface MemoryLifespanReviewProps {
  memories: CanonicalMemoryRecord[];
  onApply: (memoryId: string, patch: CanonicalMemoryPatch) => Promise<void>;
  onFinished: () => void | Promise<void>;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");
}

function formatProposalDetail(proposal: MemoryLifespanProposal): string {
  if (proposal.lifespan === "dated") {
    const expiresOn = typeof proposal.payload.expiresOn === "string" ? proposal.payload.expiresOn : "";
    return expiresOn ? `Dated · through ${expiresOn}` : "Dated";
  }
  const expiresAt =
    typeof proposal.payload.expiresAt === "string" ? Date.parse(proposal.payload.expiresAt) : Number.NaN;
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    return "Passing moment · already past";
  }
  return "Passing moment";
}

export function MemoryLifespanReview({ memories, onApply, onFinished }: MemoryLifespanReviewProps) {
  const reviewable = useMemo(() => memories.filter(isLifespanReviewable), [memories]);
  const [scanning, setScanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposals, setProposals] = useState<MemoryLifespanProposal[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  if (reviewable.length === 0 && proposals === null) return null;

  const handleScan = async () => {
    if (scanning || applying || reviewable.length === 0) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setScanning(true);
    setError(null);

    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const results = await proposeMemoryLifespans({
        storage: storageApi,
        llm: llmApi,
        memories: reviewable,
        timeZone,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setProposals(results);
      setSelectedIds(new Set());
    } catch (scanError) {
      if (isAbortError(scanError)) return;
      setError(toUserMessage(scanError, { fallback: "Couldn't review older memories. Try again." }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setScanning(false);
    }
  };

  const toggleSelection = (memoryId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(memoryId)) {
        next.delete(memoryId);
      } else {
        next.add(memoryId);
      }
      return next;
    });
  };

  const handleApplySelected = async () => {
    if (!proposals || selectedIds.size === 0 || applying) return;
    setApplying(true);
    setError(null);

    const currentById = new Map(memories.map((memory) => [memory.id, memory]));
    const now = Date.now();

    try {
      for (const proposal of proposals) {
        if (!selectedIds.has(proposal.memory.id)) continue;
        const latest = currentById.get(proposal.memory.id);
        if (!latest || latest.updatedAt !== proposal.memory.updatedAt) continue;

        const expiresAtMs =
          typeof proposal.payload.expiresAt === "string" ? Date.parse(proposal.payload.expiresAt) : Number.NaN;
        const alreadyExpired = Number.isFinite(expiresAtMs) && expiresAtMs <= now;
        const patch: CanonicalMemoryPatch = alreadyExpired
          ? { status: "stale", payload: expiredMemoryPayload(proposal.payload) }
          : { payload: proposal.payload };

        await onApply(proposal.memory.id, patch);
      }

      setProposals(null);
      setSelectedIds(new Set());
      await onFinished();
    } catch (applyError) {
      setError(toUserMessage(applyError, { fallback: "Couldn't update selected memories. Try again." }));
    } finally {
      setApplying(false);
    }
  };

  const selectedCount = selectedIds.size;

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2">
          <Clock size="0.875rem" className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <div>
            <h3 className="font-semibold text-[var(--foreground)]">Check older memories for passing moments</h3>
            <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              {reviewable.length} older automatic memor{reviewable.length === 1 ? "y has" : "ies have"} no lifespan yet.
              Review suggestions before anything changes.
            </p>
          </div>
        </div>

        {proposals === null && (
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScan()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
          >
            {scanning && <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />}
            <span>Look now</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]"
        >
          <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {proposals !== null && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
          {proposals.length === 0 ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-[var(--muted-foreground)]">None of the checked memories look like passing moments.</p>
              <button
                type="button"
                onClick={() => setProposals(null)}
                className="rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                Dismiss
              </button>
            </div>
          ) : (
            <>
              <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
                Tick the memories you want to let expire. Unticked memories stay lasting.
              </p>
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {proposals.map((proposal) => {
                  const checked = selectedIds.has(proposal.memory.id);
                  return (
                    <label
                      key={proposal.memory.id}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2 hover:bg-[var(--secondary)]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={applying}
                        onChange={() => toggleSelection(proposal.memory.id)}
                        className="mt-0.5 shrink-0 rounded border-[var(--border)]"
                      />
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="block text-[var(--foreground)]">{proposal.memory.content}</span>
                        <span className="block text-[0.6875rem] text-[var(--muted-foreground)]">
                          {formatProposalDetail(proposal)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => {
                    setProposals(null);
                    setSelectedIds(new Set());
                  }}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-45"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedCount === 0 || applying}
                  onClick={() => void handleApplySelected()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {applying && <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />}
                  <span>{selectedCount > 0 ? `Let ${selectedCount} expire` : "Let selected expire"}</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
