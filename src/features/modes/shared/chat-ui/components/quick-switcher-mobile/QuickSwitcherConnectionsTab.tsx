import { Check } from "lucide-react";
import { boolish } from "../../../../../../engine/generation/runtime-records";
import { cn } from "../../../../../../shared/lib/utils";
import type { ConnectionSummary } from "../../../../../catalog/connections/index";

interface QuickSwitcherConnectionsTabProps {
  connections: readonly ConnectionSummary[];
  activeConnectionId: string | null;
  isRandom: boolean;
  onToggleRandom: () => void;
  onSelectConnection: (connectionId: string) => void;
  onToggleRandomPool: (connectionId: string, nextInPool: boolean) => void;
}

export function QuickSwitcherConnectionsTab({
  connections,
  activeConnectionId,
  isRandom,
  onToggleRandom,
  onSelectConnection,
  onToggleRandomPool,
}: QuickSwitcherConnectionsTabProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        onClick={onToggleRandom}
        title={isRandom ? "Random pool active — click to disable" : "Use random connection from pool"}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
          isRandom
            ? "bg-amber-500/15 font-semibold text-amber-400 hover:bg-amber-500/20"
            : "text-[var(--foreground)] hover:bg-[var(--accent)]",
        )}
      >
        <span className="truncate">🎲 Random</span>
        {isRandom && <span className="shrink-0 text-[0.6875rem] font-medium text-amber-400">active</span>}
      </button>

      <div className="my-1 border-t border-[var(--border)]" />

      {connections.length === 0 ? (
        <div className="px-2.5 py-4 text-center text-xs text-[var(--muted-foreground)]">No connections found.</div>
      ) : (
        connections.map((conn) => {
          if (isRandom) {
            const inPool = boolish(conn.useForRandom);
            return (
              <button
                key={conn.id}
                type="button"
                onClick={() => onToggleRandomPool(conn.id, !inPool)}
                title={inPool ? "In random pool — click to remove" : "Click to add to random pool"}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                  inPool ? "text-[var(--foreground)]" : "text-[var(--muted-foreground)]",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                    inPool ? "border-amber-500 bg-amber-500 text-amber-950" : "border-[var(--border)] bg-transparent",
                  )}
                >
                  {inPool && <Check size="0.6875rem" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{conn.name}</span>
              </button>
            );
          }

          const isActive = conn.id === activeConnectionId;
          return (
            <button
              key={conn.id}
              type="button"
              onClick={() => onSelectConnection(conn.id)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                isActive ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]" : "text-[var(--foreground)]",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{conn.name}</span>
              {isActive && <span className="shrink-0 text-[var(--primary)]">✓</span>}
            </button>
          );
        })
      )}
    </div>
  );
}
