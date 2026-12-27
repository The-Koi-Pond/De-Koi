import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, FileDiff, Loader2 } from "lucide-react";
import type { DekiChatAccessScope, DekiEntryAction, DekiMessage } from "../../../../../engine/deki/deki-entry";
import { dekiApi } from "../../../../../shared/api/deki-api";
import { createDekiActionDiffRows } from "../../lib/deki-action-diff";
import { orderDekiDiffRowsForReading } from "../../lib/deki-diff-presentation";
import { DekiActionDiffRowView } from "../DekiDiffRows";
import { DekiCampaignCard } from "./DekiCampaignCard";
import { DekiChatAccessCard } from "./DekiChatAccessCard";
import { DekiWebResearchCard } from "./DekiWebResearchCard";
import { actionCardTitle, actionPreviewRows } from "./deki-surface-helpers";

type DekiActionCardProps = {
  message: DekiMessage;
  busy: boolean;
  error?: string;
  onApplyRecordAction: (message: DekiMessage) => void;
  onApproveWebResearch: (message: DekiMessage) => void;
  onDeclineWebResearch: (message: DekiMessage) => void;
  onGrantChatAccess: (
    message: DekiMessage,
    selection: { scope: DekiChatAccessScope; window: { messageCount: number } },
  ) => void;
  onDeclineChatAccess: (message: DekiMessage) => void;
};

type CurrentRecordState =
  | { status: "idle"; record: Record<string, unknown> | null }
  | { status: "loading"; record: null }
  | { status: "ready"; record: Record<string, unknown> | null }
  | { status: "error"; record: null; message: string };

function RecordActionCard({
  message,
  action,
  busy,
  error,
  onApply,
}: {
  message: DekiMessage;
  action: Extract<DekiEntryAction, { type: "create_record" | "edit_record" | "apply_lorebook_redraft" }>;
  busy: boolean;
  error?: string;
  onApply: () => void;
}) {
  const applied = message.actionApplication?.status === "applied";
  const [currentRecordState, setCurrentRecordState] = useState<CurrentRecordState>({
    status: "idle",
    record: null,
  });

  useEffect(() => {
    if (applied || action.type !== "edit_record") {
      setCurrentRecordState({ status: "idle", record: null });
      return;
    }
    let cancelled = false;
    setCurrentRecordState({ status: "loading", record: null });
    dekiApi.actions
      .currentRecord(action)
      .then((result) => {
        if (cancelled) return;
        setCurrentRecordState({ status: "ready", record: result?.record ?? null });
      })
      .catch(() => {
        if (cancelled) return;
        setCurrentRecordState({
          status: "error",
          record: null,
          message: "Couldn't load the current record for diff comparison.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [applied, action, message.id]);

  const diffRows = useMemo(() => {
    if (applied) return [];
    return orderDekiDiffRowsForReading(createDekiActionDiffRows(action, currentRecordState.record));
  }, [applied, action, currentRecordState.record]);

  const changedCount = useMemo(() => {
    if (action.type === "edit_record") {
      return diffRows.filter((row) => row.status === "changed" || row.status === "added" || row.status === "removed")
        .length;
    }
    return diffRows.length;
  }, [action.type, diffRows]);

  const summaryRows = useMemo(() => (applied ? [] : actionPreviewRows(action)), [applied, action]);

  return (
    <div className="mb-3 ml-[4.5rem] mr-4 mt-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-3 text-xs text-[var(--foreground)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
          <FileDiff size="0.875rem" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{actionCardTitle(action)}</div>
        </div>
        {applied && (
          <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-lg bg-emerald-500/10 px-2 font-semibold text-emerald-500">
            <Check size="0.75rem" />
            Applied
          </span>
        )}
      </div>

      {!applied && (
        <>
          {action.rationale && <p className="mt-2 leading-relaxed text-[var(--foreground)]/80">{action.rationale}</p>}

          {summaryRows.length > 0 && (
            <dl className="mt-2 grid gap-1 rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/45 px-2.5 py-2">
              {summaryRows.map((row) => (
                <div key={row.label} className="grid grid-cols-[5rem_1fr] gap-2 text-[0.6875rem]">
                  <dt className="font-semibold text-[var(--muted-foreground)]">{row.label}</dt>
                  <dd className="min-w-0 truncate text-[var(--foreground)]/85">{row.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {action.type === "edit_record" && currentRecordState.status === "loading" && (
            <div className="mt-2 flex items-center gap-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              <Loader2 size="0.75rem" className="animate-spin" />
              Loading current record...
            </div>
          )}

          {action.type === "edit_record" && currentRecordState.status === "error" && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[0.6875rem] text-amber-500">
              <AlertCircle size="0.75rem" className="mt-[0.0625rem] shrink-0" />
              <span>{currentRecordState.message}</span>
            </div>
          )}

          {action.type === "edit_record" &&
            currentRecordState.status === "ready" &&
            currentRecordState.record === null && (
              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[0.6875rem] text-amber-500">
                <AlertCircle size="0.75rem" className="mt-[0.0625rem] shrink-0" />
                <span>Current record was not found; showing proposed fields.</span>
              </div>
            )}

          {diffRows.length > 0 && (
            <div className="mt-2.5 overflow-hidden rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/55">
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)]/70 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
                  Diff preview
                </span>
                <span className="rounded-full bg-[var(--card)] px-2 py-0.5 text-[0.625rem] font-semibold text-[var(--muted-foreground)]">
                  {action.type === "edit_record" ? `${changedCount} changed` : `${changedCount} added`}
                </span>
              </div>
              <div className="max-h-80 overflow-auto">
                {diffRows.map((row) => (
                  <DekiActionDiffRowView key={row.path} row={row} />
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-500/10 px-2 py-1.5 text-[0.6875rem] text-red-500">
              <AlertCircle size="0.75rem" className="mt-[0.0625rem] shrink-0" />
              <span className="min-w-0">{error}</span>
            </div>
          )}

          <div className="mt-3 flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={onApply}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 font-semibold text-white transition-all hover:bg-emerald-400 active:scale-95 disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Check size="0.8125rem" />}
              Apply
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function DekiActionCard({
  message,
  busy,
  error,
  onApplyRecordAction,
  onApproveWebResearch,
  onDeclineWebResearch,
  onGrantChatAccess,
  onDeclineChatAccess,
}: DekiActionCardProps) {
  const action = message.action;
  if (!action || action.type === "none") return null;

  if (action.type === "start_campaign") {
    return <DekiCampaignCard action={action} />;
  }

  if (action.type === "request_web_research") {
    return (
      <DekiWebResearchCard
        message={message}
        action={action}
        busy={busy}
        error={error}
        onApprove={() => onApproveWebResearch(message)}
        onDecline={() => onDeclineWebResearch(message)}
      />
    );
  }

  if (action.type === "request_chat_access") {
    return (
      <DekiChatAccessCard
        message={message}
        action={action}
        busy={busy}
        error={error}
        onGrant={(selection) => onGrantChatAccess(message, selection)}
        onDecline={() => onDeclineChatAccess(message)}
      />
    );
  }

  return (
    <RecordActionCard
      message={message}
      action={action}
      busy={busy}
      error={error}
      onApply={() => onApplyRecordAction(message)}
    />
  );
}
