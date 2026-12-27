import { AlertCircle, Check, Globe, Loader2, X } from "lucide-react";
import type { DekiEntryAction, DekiMessage } from "../../../../../engine/deki/deki-entry";
import { cn } from "../../../../../shared/lib/utils";
import { actionCardTitle, DEKI_WEB_RESEARCH_DECLINED_RESULT_ID } from "./deki-surface-helpers";

type WebResearchAction = Extract<DekiEntryAction, { type: "request_web_research" }>;

type DekiWebResearchCardProps = {
  message: DekiMessage;
  action: WebResearchAction;
  busy: boolean;
  error?: string;
  onApprove: () => void;
  onDecline: () => void;
};

export function DekiWebResearchCard({ message, action, busy, error, onApprove, onDecline }: DekiWebResearchCardProps) {
  const handled = message.actionApplication?.status === "applied";
  const declined = handled && message.actionApplication?.resultId === DEKI_WEB_RESEARCH_DECLINED_RESULT_ID;

  const previewRows: Array<{ label: string; value: string }> = [{ label: "Query", value: action.scope.query }];
  if (action.sources && action.sources.length > 0) {
    previewRows.push({ label: "Sources", value: action.sources.join(", ") });
  }
  if (action.scope.allowedDomains && action.scope.allowedDomains.length > 0) {
    previewRows.push({ label: "Domains", value: action.scope.allowedDomains.join(", ") });
  }

  return (
    <div className="mb-3 ml-[4.5rem] mr-4 mt-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-3 text-xs text-[var(--foreground)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
          <Globe size="0.875rem" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{actionCardTitle(action)}</div>
          <div className="text-[0.6875rem] text-[var(--muted-foreground)]">
            Search the web and read public source pages before answering
          </div>
        </div>
        {handled && (
          <span
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold",
              declined ? "bg-[var(--secondary)] text-[var(--muted-foreground)]" : "bg-emerald-500/10 text-emerald-500",
            )}
          >
            {!declined && <Check size="0.75rem" />}
            {declined ? "Declined" : "Approved"}
          </span>
        )}
      </div>

      {action.reason && <p className="mt-2 leading-relaxed text-[var(--foreground)]/80">{action.reason}</p>}

      {!handled && (
        <dl className="mt-2.5 grid gap-1.5 rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/55 px-2.5 py-2">
          {previewRows.map((row) => (
            <div key={row.label} className="grid grid-cols-[4.5rem_1fr] gap-2 text-[0.75rem]">
              <dt className="font-semibold text-[var(--muted-foreground)]">{row.label}</dt>
              <dd className="min-w-0 break-words text-[var(--foreground)]/90">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {error && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-500/10 px-2 py-1.5 text-[0.6875rem] text-red-500">
          <AlertCircle size="0.75rem" className="mt-[0.0625rem] shrink-0" />
          <span className="min-w-0">{error}</span>
        </div>
      )}

      {!handled && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onDecline}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3 font-semibold text-[var(--foreground)]/75 transition-all hover:bg-[var(--accent)] active:scale-95 disabled:cursor-default disabled:opacity-60"
          >
            <X size="0.8125rem" />
            Not now
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onApprove}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-3 font-semibold text-white transition-all hover:bg-sky-400 active:scale-95 disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Globe size="0.8125rem" />}
            Search web
          </button>
        </div>
      )}
    </div>
  );
}
