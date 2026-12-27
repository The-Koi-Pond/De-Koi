import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Loader2, LockKeyhole, X } from "lucide-react";
import {
  DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT,
  type DekiChatAccessScope,
  type DekiChatAccessWindow,
  type DekiEntryAction,
  type DekiMessage,
} from "../../../../../engine/deki/deki-entry";
import { cn } from "../../../../../shared/lib/utils";
import {
  DEKI_CHAT_ACCESS_DECLINED_RESULT_ID,
  formatChatAccessScopeLabel,
  formatChatAccessWindowLabel,
  normalizeChatAccessWindow,
} from "./deki-surface-helpers";

type ChatAccessAction = Extract<DekiEntryAction, { type: "request_chat_access" }>;

type ScopeOption = {
  value: string;
  label: string;
  scope: DekiChatAccessScope;
};

type WindowOption = {
  value: string;
  label: string;
  count: number;
};

function buildScopeOptions(suggested: DekiChatAccessScope): ScopeOption[] {
  const options: ScopeOption[] = [
    {
      value: "suggested",
      label: `Deki's suggestion: ${formatChatAccessScopeLabel(suggested)}`,
      scope: suggested,
    },
  ];
  if (suggested.type === "character") {
    const latestScope: DekiChatAccessScope = {
      type: "latest_character",
      characterId: suggested.characterId ?? null,
      characterName: suggested.characterName ?? null,
    };
    options.push({
      value: "latest-character",
      label: formatChatAccessScopeLabel(latestScope),
      scope: latestScope,
    });
  } else if (suggested.type === "latest_character") {
    const allScope: DekiChatAccessScope = {
      type: "character",
      characterId: suggested.characterId ?? null,
      characterName: suggested.characterName ?? null,
    };
    options.push({
      value: "all-character",
      label: formatChatAccessScopeLabel(allScope),
      scope: allScope,
    });
  }
  return options;
}

const PRESET_WINDOW_COUNTS: readonly { value: string; count: number }[] = [
  { value: "10", count: 10 },
  { value: "25", count: 25 },
  { value: "50", count: 50 },
  { value: "100", count: 100 },
  { value: "max", count: DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT },
];

function buildWindowOptions(suggestedWindow?: DekiChatAccessWindow | null): WindowOption[] {
  const { messageCount: suggestedCount } = normalizeChatAccessWindow(suggestedWindow);
  const options: WindowOption[] = [];
  let insertedSuggested = false;

  for (const preset of PRESET_WINDOW_COUNTS) {
    if (preset.count === suggestedCount) {
      options.push({
        value: "suggested",
        label: `Deki's suggestion: Up to ${suggestedCount} recent messages per chat`,
        count: suggestedCount,
      });
      insertedSuggested = true;
    } else {
      if (!insertedSuggested && suggestedCount < preset.count) {
        options.push({
          value: "suggested",
          label: `Deki's suggestion: Up to ${suggestedCount} recent messages per chat`,
          count: suggestedCount,
        });
        insertedSuggested = true;
      }
      options.push({
        value: preset.value,
        label: `${preset.count} recent messages per chat`,
        count: preset.count,
      });
    }
  }

  if (!insertedSuggested) {
    options.push({
      value: "suggested",
      label: `Deki's suggestion: Up to ${suggestedCount} recent messages per chat`,
      count: suggestedCount,
    });
  }

  return options;
}

type DekiChatAccessCardProps = {
  message: DekiMessage;
  action: ChatAccessAction;
  busy: boolean;
  error?: string;
  onGrant: (selection: { scope: DekiChatAccessScope; window: { messageCount: number } }) => void;
  onDecline: () => void;
};

export function DekiChatAccessCard({ message, action, busy, error, onGrant, onDecline }: DekiChatAccessCardProps) {
  const handled = message.actionApplication?.status === "applied";
  const declined = handled && message.actionApplication?.resultId === DEKI_CHAT_ACCESS_DECLINED_RESULT_ID;

  const scopeOptions = useMemo(() => buildScopeOptions(action.scope), [action.scope]);
  const windowOptions = useMemo(() => buildWindowOptions(action.window), [action.window]);

  const [selectedScopeKey, setSelectedScopeKey] = useState("suggested");
  const [selectedWindowKey, setSelectedWindowKey] = useState("suggested");

  useEffect(() => {
    setSelectedScopeKey("suggested");
    setSelectedWindowKey("suggested");
  }, [message.id, action]);

  const handleGrant = () => {
    const scopeOption = scopeOptions.find((option) => option.value === selectedScopeKey) ?? scopeOptions[0]!;
    const windowOption = windowOptions.find((option) => option.value === selectedWindowKey) ?? windowOptions[0]!;
    onGrant({
      scope: scopeOption.scope,
      window: { messageCount: windowOption.count },
    });
  };

  return (
    <div className="mb-3 ml-[4.5rem] mr-4 mt-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-3 text-xs text-[var(--foreground)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500">
          <LockKeyhole size="0.875rem" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">Chat context and scoped memory access</div>
          <div className="text-[0.6875rem] text-[var(--muted-foreground)]">
            Deki can read memories in the selected chats. Memory edits still require an explicit request.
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
            {declined ? "Declined" : "Granted"}
          </span>
        )}
      </div>

      {action.rationale && <p className="mt-2 leading-relaxed text-[var(--foreground)]/80">{action.rationale}</p>}

      {handled ? (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[0.6875rem] text-[var(--muted-foreground)]">
          <span>{formatChatAccessScopeLabel(action.scope)}</span>
          <span>·</span>
          <span>{formatChatAccessWindowLabel(action.window)}</span>
        </div>
      ) : (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">Scope</span>
            <select
              aria-label="Chat access scope"
              value={selectedScopeKey}
              disabled={busy}
              onChange={(event) => setSelectedScopeKey(event.target.value)}
              className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
            >
              {scopeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="grid gap-1">
            <span className="text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">Window</span>
            <select
              aria-label="Chat access window"
              value={selectedWindowKey}
              disabled={busy}
              onChange={(event) => setSelectedWindowKey(event.target.value)}
              className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
            >
              {windowOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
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
            aria-label="Decline chat access"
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
            onClick={handleGrant}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 font-semibold text-white transition-all hover:bg-emerald-400 active:scale-95 disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Check size="0.8125rem" />}
            Grant access
          </button>
        </div>
      )}
    </div>
  );
}
