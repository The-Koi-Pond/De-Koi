import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, Sparkles, Trash2 } from "lucide-react";
import type { LorebookEntry } from "../../../../../engine/contracts/types/lorebook";
import { lorebookCommandApi } from "../../../../../shared/api/lorebook-command-api";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useConnections } from "../../../connections/index";
import { lorebookKeys, useBulkUnvectorizeLorebookEntries } from "../../hooks/use-lorebooks";
import { readBoolFlag } from "./lorebook-editor-utils";

interface LorebookVectorizeSectionProps {
  lorebookId: string;
  entries: LorebookEntry[];
  excludeFromVectorization: boolean;
  hasUnsavedVectorizationToggle: boolean;
}

type VectorizeResult = {
  tone: "success" | "error";
  message: string;
};

interface VectorizeResponse {
  vectorized?: number;
  skipped?: number;
  total?: number;
  message?: string;
}

export function LorebookVectorizeSection({
  lorebookId,
  entries,
  excludeFromVectorization,
  hasUnsavedVectorizationToggle,
}: LorebookVectorizeSectionProps) {
  const queryClient = useQueryClient();
  const { data: connections = [] } = useConnections();
  const unvectorizeEntries = useBulkUnvectorizeLorebookEntries();

  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [vectorizing, setVectorizing] = useState(false);
  const [result, setResult] = useState<VectorizeResult | null>(null);

  const embeddingConnections = useMemo(
    () =>
      connections.filter(
        (conn) =>
          conn.id !== "__local_sidecar__" &&
          conn.provider !== "openai_chatgpt" &&
          conn.provider !== "claude_subscription" &&
          typeof conn.embeddingModel === "string" &&
          conn.embeddingModel.trim().length > 0,
      ),
    [connections],
  );

  useEffect(() => {
    if (embeddingConnections.length === 0) {
      if (selectedConnectionId) setSelectedConnectionId("");
      return;
    }
    if (!selectedConnectionId || !embeddingConnections.some((conn) => conn.id === selectedConnectionId)) {
      setSelectedConnectionId(embeddingConnections[0].id);
    }
  }, [embeddingConnections, selectedConnectionId]);

  useEffect(() => {
    setResult(null);
  }, [lorebookId]);

  const selectedConnection = useMemo(
    () => embeddingConnections.find((conn) => conn.id === selectedConnectionId) ?? null,
    [embeddingConnections, selectedConnectionId],
  );

  const vectorizableEntries = useMemo(
    () => (excludeFromVectorization ? [] : entries.filter((entry) => !readBoolFlag(entry.excludeFromVectorization))),
    [entries, excludeFromVectorization],
  );

  const vectorizedEntryIds = useMemo(
    () =>
      entries.filter((entry) => Array.isArray(entry.embedding) && entry.embedding.length > 0).map((entry) => entry.id),
    [entries],
  );

  const vectorizedCount = useMemo(
    () => vectorizableEntries.filter((entry) => Array.isArray(entry.embedding) && entry.embedding.length > 0).length,
    [vectorizableEntries],
  );

  const vectorizableEntryCount = vectorizableEntries.length;
  const missingCount = Math.max(0, vectorizableEntryCount - vectorizedCount);
  const allVectorized = vectorizableEntryCount > 0 && missingCount === 0;

  const handleVectorize = async () => {
    if (!selectedConnection || excludeFromVectorization || hasUnsavedVectorizationToggle) return;
    const model = selectedConnection.embeddingModel?.trim();
    if (!model) return;

    setVectorizing(true);
    setResult(null);
    try {
      const response = await lorebookCommandApi.vectorize<VectorizeResponse>(lorebookId, {
        connectionId: selectedConnection.id,
        model,
        onlyMissing: !allVectorized,
      });
      await queryClient.invalidateQueries({ queryKey: lorebookKeys.entries(lorebookId) });
      const count = typeof response?.vectorized === "number" ? response.vectorized : null;
      const fallbackMessage =
        count !== null
          ? `Vectorized ${count} ${count === 1 ? "entry" : "entries"}.`
          : allVectorized
            ? "Re-vectorized lorebook entries."
            : "Vectorized missing lorebook entries.";
      setResult({
        tone: "success",
        message: response?.message?.trim() || fallbackMessage,
      });
    } catch (error) {
      setResult({
        tone: "error",
        message: toUserMessage(error, { fallback: "Couldn't vectorize lorebook entries. Try again." }),
      });
    } finally {
      setVectorizing(false);
    }
  };

  const handleUnvectorizeAll = async () => {
    if (vectorizedEntryIds.length === 0 || unvectorizeEntries.isPending) return;
    const confirmed = await showConfirmDialog({
      title: "Unvectorize Lorebook",
      message: `Remove stored embeddings from ${vectorizedEntryIds.length} vectorized ${
        vectorizedEntryIds.length === 1 ? "entry" : "entries"
      }?`,
      confirmLabel: "Unvectorize",
      tone: "destructive",
    });
    if (!confirmed) return;

    setResult(null);
    try {
      const response = await unvectorizeEntries.mutateAsync({
        lorebookId,
        entryIds: vectorizedEntryIds,
      });
      setResult({
        tone: "success",
        message: `Cleared embeddings from ${response.cleared} ${response.cleared === 1 ? "entry" : "entries"}.`,
      });
    } catch (error) {
      setResult({
        tone: "error",
        message: toUserMessage(error, { fallback: "Couldn't clear entry embeddings. Try again." }),
      });
    }
  };

  const canVectorize =
    !vectorizing &&
    !unvectorizeEntries.isPending &&
    !excludeFromVectorization &&
    !hasUnsavedVectorizationToggle &&
    !!selectedConnection &&
    vectorizableEntryCount > 0;

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/45 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
          <Sparkles size="0.875rem" className="text-amber-400" />
          <span>Semantic Vectorization</span>
        </div>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-[0.6875rem] font-medium ring-1",
            allVectorized
              ? "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]",
          )}
        >
          {vectorizedCount}/{vectorizableEntryCount} entries vectorized
        </span>
      </div>

      {hasUnsavedVectorizationToggle && (
        <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[0.6875rem] text-amber-200">
          Save this lorebook before vectorizing so the updated No Vector setting takes effect.
        </p>
      )}

      {excludeFromVectorization && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--card)]/50 px-2.5 py-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
          No Vector is enabled for this lorebook. Turn it off and save to generate embeddings.
        </p>
      )}

      {!excludeFromVectorization && embeddingConnections.length === 0 && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--card)]/50 px-2.5 py-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
          No connection with an embedding model configured. Set an embedding model on a supported connection first.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={selectedConnectionId}
          onChange={(event) => setSelectedConnectionId(event.target.value)}
          disabled={embeddingConnections.length === 0 || excludeFromVectorization || vectorizing}
          aria-label="Embedding connection"
          className="min-w-[12rem] flex-1 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50"
        >
          {embeddingConnections.length === 0 ? (
            <option value="">No embedding connection</option>
          ) : (
            embeddingConnections.map((conn) => (
              <option key={conn.id} value={conn.id}>
                {conn.name} ({conn.embeddingModel?.trim()})
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={() => void handleVectorize()}
          disabled={!canVectorize}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {vectorizing ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Sparkles size="0.8125rem" />}
          <span>
            {vectorizing ? "Vectorizing…" : allVectorized ? "Re-vectorize all" : `Vectorize (${missingCount})`}
          </span>
        </button>

        {vectorizedEntryIds.length > 0 && (
          <button
            type="button"
            onClick={() => void handleUnvectorizeAll()}
            disabled={vectorizing || unvectorizeEntries.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-45"
          >
            <Trash2 size="0.75rem" />
            <span>Unvectorize all</span>
          </button>
        )}
      </div>

      {result && (
        <div
          className={cn(
            "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[0.6875rem] ring-1",
            result.tone === "success"
              ? "bg-emerald-400/10 text-emerald-300 ring-emerald-400/25"
              : "bg-[var(--destructive)]/10 text-[var(--destructive)] ring-[var(--destructive)]/25",
          )}
        >
          {result.tone === "success" ? (
            <CheckCircle2 size="0.8125rem" className="shrink-0" />
          ) : (
            <AlertCircle size="0.8125rem" className="shrink-0" />
          )}
          <span>{result.message}</span>
        </div>
      )}
    </section>
  );
}
