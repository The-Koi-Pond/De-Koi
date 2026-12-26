import { BookOpen, RefreshCw } from "lucide-react";
import type { Lorebook } from "../../../../../../engine/contracts/types/lorebook";
import { cn } from "../../../../../../shared/lib/utils";
import { metadataNumber, metadataString } from "../../lib/chat-settings-metadata";

interface LorebookKeeperCardProps {
  chatId: string;
  metadata: Record<string, unknown>;
  lorebooks: Lorebook[];
  agentProcessing: boolean;
  onRetryBackfill: (chatId: string) => void;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function LorebookKeeperCard({
  chatId,
  metadata,
  lorebooks,
  agentProcessing,
  onRetryBackfill,
  onMetadataPatch,
}: LorebookKeeperCardProps) {
  const targetLorebookId = metadataString(metadata.lorebookKeeperTargetLorebookId);
  const readBehindMessages = Math.max(
    0,
    Math.min(100, Math.trunc(metadataNumber(metadata.lorebookKeeperReadBehindMessages, 0))),
  );
  const reviewRequired = metadata.lorebookKeeperReviewRequired !== false;

  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
          <BookOpen size="0.8125rem" className="text-[var(--primary)]" />
          <span>Lorebook Keeper</span>
        </div>
        <button
          type="button"
          disabled={agentProcessing}
          onClick={() => onRetryBackfill(chatId)}
          className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.625rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RefreshCw size="0.625rem" className={cn(agentProcessing && "animate-spin")} />
          Backfill Unprocessed
        </button>
      </div>

      <label className="block space-y-1">
        <span className="block text-[0.625rem] font-medium text-[var(--muted-foreground)]">Target Lorebook</span>
        <select
          value={targetLorebookId}
          onChange={(event) => onMetadataPatch({ lorebookKeeperTargetLorebookId: event.target.value || null })}
          className="w-full rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
        >
          <option value="">Use scoped active lorebook</option>
          {lorebooks.map((lb) => (
            <option key={lb.id} value={lb.id}>
              {lb.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-center justify-between gap-2">
        <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Read Behind</span>
        <input
          type="number"
          min={0}
          max={100}
          value={readBehindMessages}
          onChange={(event) => {
            const parsed = Number(event.target.value);
            if (!Number.isFinite(parsed)) return;
            const clamped = Math.max(0, Math.min(100, Math.trunc(parsed)));
            onMetadataPatch({ lorebookKeeperReadBehindMessages: clamped });
          }}
          className="w-16 rounded-md bg-[var(--background)] px-2 py-1 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
        />
      </label>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Review before saving</span>
        <button
          type="button"
          aria-pressed={reviewRequired}
          onClick={() => onMetadataPatch({ lorebookKeeperReviewRequired: !reviewRequired })}
          className={cn(
            "rounded-md px-2.5 py-1 text-[0.625rem] font-medium transition-colors ring-1",
            reviewRequired
              ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-[var(--primary)]/30"
              : "bg-[var(--background)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
          )}
        >
          {reviewRequired ? "On" : "Off"}
        </button>
      </div>
    </div>
  );
}
