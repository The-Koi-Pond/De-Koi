import { useEffect, useState } from "react";
import { Check, Code2, Pencil, RefreshCw, X } from "lucide-react";
import { useUpdateAgentRunData, type AgentRunRow } from "../../../../catalog/agents/index";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import {
  formatResultTypeLabel,
  formatRunDraft,
  formatRunPreview,
  formatRunTime,
  getRunEditMode,
  parseRunDraft,
} from "./custom-agent-menu-helpers";

interface CustomAgentRunItemProps {
  run: AgentRunRow;
  onRetryAgent?: (agentType: string) => void;
  retryBusy?: boolean;
  onClose?: () => void;
}

export function CustomAgentRunItem({ run, onRetryAgent, retryBusy = false, onClose }: CustomAgentRunItemProps) {
  const updateRun = useUpdateAgentRunData();
  const editMode = getRunEditMode(run.resultData);
  const initialDraft = formatRunDraft(run.resultData, editMode);
  const previewText = formatRunPreview(run.resultData);
  const formattedTime = formatRunTime(run.createdAt);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialDraft);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(initialDraft);
    }
  }, [editing, initialDraft]);

  const handleToggleEdit = () => {
    setError(null);
    setEditing((prev) => !prev);
  };

  const handleSave = async () => {
    const parsed = parseRunDraft(draft, run.resultData, editMode);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    try {
      await updateRun.mutateAsync({
        id: run.id,
        chatId: run.chatId,
        resultData: parsed.value,
      });
      setEditing(false);
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't save output. Try again." }));
    }
  };

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)]/55 p-2">
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="truncate text-[0.625rem] font-semibold text-[var(--popover-foreground)]">
              {run.agentName}
            </span>
            <span className="rounded bg-[var(--secondary)] px-1 py-px text-[0.5625rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              {formatResultTypeLabel(run.resultType)}
            </span>
            {formattedTime && (
              <span className="text-[0.5625rem] text-[var(--muted-foreground)]/75">{formattedTime}</span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onRetryAgent && run.agentType && (
            <button
              type="button"
              disabled={retryBusy}
              onClick={() => {
                onRetryAgent(run.agentType);
                onClose?.();
              }}
              aria-label={`Re-run ${run.agentName}`}
              title={retryBusy ? "Agents are busy" : `Re-run ${run.agentName}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]/60 hover:text-[var(--accent-foreground)] disabled:opacity-40"
            >
              <RefreshCw size="0.625rem" className={cn(retryBusy && "animate-spin")} />
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleEdit}
            title={editing ? "Close editor" : "Edit output"}
            aria-label={editing ? "Close editor" : "Edit output"}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]/60 hover:text-[var(--accent-foreground)]"
          >
            {editing ? <X size="0.625rem" /> : <Pencil size="0.625rem" />}
          </button>
        </div>
      </div>

      {!editing ? (
        <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[0.625rem] leading-relaxed text-[var(--popover-foreground)]/80">
          {previewText}
        </pre>
      ) : (
        <div className="mt-1.5 space-y-1.5">
          <textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error) setError(null);
            }}
            spellCheck={false}
            rows={5}
            className="w-full resize-y rounded-md border border-[var(--input)] bg-[var(--secondary)]/45 px-2 py-1.5 font-mono text-[0.625rem] leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--ring)] focus:ring-1 focus:ring-[var(--ring)]"
          />
          {error && <p className="text-[0.625rem] text-red-400">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded bg-[var(--secondary)] px-1.5 py-0.5 text-[0.5625rem] font-medium text-[var(--muted-foreground)]">
              {editMode === "json" && <Code2 size="0.625rem" />}
              {editMode === "json" ? "JSON" : "Text"}
            </span>
            <button
              type="button"
              disabled={updateRun.isPending}
              onClick={() => {
                void handleSave();
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)]/15 px-2 py-1 text-[0.625rem] font-semibold text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:opacity-50"
            >
              <Check size="0.625rem" />
              {updateRun.isPending ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
