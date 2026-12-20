import { useEffect, useRef, useState } from "react";
import { Hourglass } from "lucide-react";
import { toast } from "sonner";

import type { CanonicalMemoryRecord } from "../../../../engine/contracts/types/memory";
import {
  expiredMemoryPayload,
  isLifespanReviewable,
  isMemoryExpired,
} from "../../../../engine/entities/memory-lifespan";
import {
  proposeMemoryLifespans,
  type MemoryLifespanProposal,
} from "../../../../engine/generation/memory-lifespan-review";
import { llmApi } from "../../../../shared/api/llm-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUpdateCharacterMemory } from "../hooks/use-character-memories";

type MemoryLifespanReviewProps = {
  characterId: string;
  memories: CanonicalMemoryRecord[];
  onFinished: () => void;
};

/** Finds memories saved before lifespans existed that were only true for a moment. Changes only what is ticked. */
export function MemoryLifespanReview({ characterId, memories, onFinished }: MemoryLifespanReviewProps) {
  const updateMemory = useUpdateCharacterMemory(characterId);
  const abortRef = useRef<AbortController | null>(null);
  const [proposals, setProposals] = useState<MemoryLifespanProposal[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"looking" | "applying" | null>(null);
  const reviewable = memories.filter(isLifespanReviewable);

  useEffect(() => () => abortRef.current?.abort(), []);

  const look = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("looking");
    try {
      const found = await proposeMemoryLifespans({
        storage: storageApi,
        llm: llmApi,
        memories: reviewable,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setProposals(found);
      setSelected(new Set());
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error(toUserMessage(error, { fallback: "Couldn't review memories. Try again." }));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  };

  const apply = async () => {
    if (!proposals) return;
    setBusy("applying");
    const done = new Set<string>();
    try {
      for (const { memory, payload } of proposals.filter((proposal) => selected.has(proposal.memory.id))) {
        // The list may be minutes old: leave alone anything changed since.
        const current = memories.find((candidate) => candidate.id === memory.id);
        if (!current || current.updatedAt !== memory.updatedAt) continue;
        const expired = isMemoryExpired({ ...memory, payload }, Date.now());
        await updateMemory.mutateAsync({
          memoryId: memory.id,
          patch: expired ? { status: "stale", payload: expiredMemoryPayload(payload) } : { payload },
        });
        done.add(memory.id);
      }
      toast.success(`Updated ${done.size} ${done.size === 1 ? "memory" : "memories"}. Find them under Expired.`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: `Stopped after ${done.size}. The rest are unchanged.` }));
    } finally {
      setProposals((current) => current?.filter((proposal) => !done.has(proposal.memory.id)) ?? null);
      setSelected((current) => new Set([...current].filter((id) => !done.has(id))));
      setBusy(null);
      onFinished();
    }
  };

  if (reviewable.length === 0 && !proposals?.length) return null;
  const allSelected = !!proposals?.length && selected.size === proposals.length;

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Hourglass size="0.95rem" /> Find passing memories
      </p>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
        Looks through {reviewable.length} older {reviewable.length === 1 ? "memory" : "memories"} for things that were
        only true at the time. Uses your memory helper model. Nothing changes until you choose.
      </p>
      {proposals?.length === 0 && <p className="mt-3 text-sm">Nothing looks out of date.</p>}
      {!!proposals?.length && (
        <div className="mt-3 space-y-2">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={busy !== null}
              onChange={() => setSelected(allSelected ? new Set() : new Set(proposals.map(({ memory }) => memory.id)))}
              className="accent-[var(--primary)]"
            />
            Select all {proposals.length}
          </label>
          {proposals.map(({ memory, lifespan, payload }) => (
            <label
              key={memory.id}
              className="flex cursor-pointer gap-3 rounded-xl border border-[var(--border)] p-3 hover:bg-[var(--accent)]"
            >
              <input
                type="checkbox"
                checked={selected.has(memory.id)}
                disabled={busy !== null}
                onChange={(event) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.add(memory.id);
                    else next.delete(memory.id);
                    return next;
                  })
                }
                className="mt-1 accent-[var(--primary)]"
              />
              <span className="min-w-0 text-sm leading-relaxed">
                {memory.content}
                <span className="block text-xs text-[var(--muted-foreground)]">
                  {lifespan === "passing" ? "Passing moment" : "Dated"} ·{" "}
                  {isMemoryExpired({ ...memory, payload }, Date.now()) ? "expired" : "expires"}{" "}
                  {new Date(String(payload.expiresAt)).toLocaleDateString()}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {!proposals?.length && (
          <button
            type="button"
            disabled={busy !== null || reviewable.length === 0}
            onClick={() => void look()}
            className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--accent)] disabled:opacity-40"
          >
            {busy === "looking" ? "Looking…" : "Look now"}
          </button>
        )}
        {!!proposals?.length && (
          <>
            <button
              type="button"
              disabled={busy !== null || selected.size === 0}
              onClick={() => void apply()}
              className="rounded-xl bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-40"
            >
              {busy === "applying" ? "Saving…" : `Let ${selected.size || ""} expire`.replace("  ", " ")}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setProposals(null)}
              className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--accent)] disabled:opacity-40"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}
