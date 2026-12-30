import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Sparkles, X } from "lucide-react";
import { usePresence } from "../../../../shared/hooks/use-presence";
import { motionStyle } from "../../../../shared/lib/motion";
import { cn } from "../../../../shared/lib/utils";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { ContinuityIssueChecklist } from "./ContinuityIssueChecklist";

const BUBBLE_EXIT_MS = 180;

const bubbleMotion = motionStyle({
  enterFrom: { x: 12, opacity: 0 },
  exitTo: { x: 16, opacity: 0 },
  durationMs: 180,
  exitDurationMs: BUBBLE_EXIT_MS,
});

export function AgentThoughtBubbles({ enabledAgentTypes }: { enabledAgentTypes?: Set<string> }) {
  const thoughtBubbles = useAgentStore((s) => s.thoughtBubbles);
  const isProcessing = useAgentStore((s) => s.isProcessing);
  const dismissThoughtBubble = useAgentStore((s) => s.dismissThoughtBubble);
  const clearThoughtBubbles = useAgentStore((s) => s.clearThoughtBubbles);
  const [collapsed, setCollapsed] = useState(false);

  const visibleBubbles = useMemo(
    () =>
      thoughtBubbles
        .map((bubble, storeIndex) => ({ bubble, storeIndex }))
        .filter(({ bubble }) => !enabledAgentTypes || enabledAgentTypes.has(bubble.agentId)),
    [enabledAgentTypes, thoughtBubbles],
  );

  const entries = usePresence(visibleBubbles, ({ bubble }) => `${bubble.agentId}:${bubble.timestamp}`, BUBBLE_EXIT_MS);

  if (entries.length === 0 && !isProcessing) {
    return null;
  }

  const dismissVisible = () => {
    if (!enabledAgentTypes || visibleBubbles.length === thoughtBubbles.length) {
      clearThoughtBubbles();
      return;
    }
    const descending = [...visibleBubbles].map((entry) => entry.storeIndex).sort((a, b) => b - a);
    for (const index of descending) {
      dismissThoughtBubble(index);
    }
  };

  return (
    <aside
      aria-label="Agent notes"
      className="fixed bottom-20 right-4 z-50 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)]/95 shadow-xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/60 px-3 py-2">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-[var(--foreground)]"
        >
          {isProcessing ? (
            <Loader2 size="0.8125rem" className="shrink-0 animate-spin text-[var(--primary)]" aria-hidden="true" />
          ) : (
            <Sparkles size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          )}
          <span className="truncate">{isProcessing ? "Agents thinking..." : "Agent Notes"}</span>
          {visibleBubbles.length > 0 && (
            <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
              {visibleBubbles.length}
            </span>
          )}
          {collapsed ? (
            <ChevronUp size="0.75rem" className="ml-auto shrink-0 text-[var(--muted-foreground)]" />
          ) : (
            <ChevronDown size="0.75rem" className="ml-auto shrink-0 text-[var(--muted-foreground)]" />
          )}
        </button>

        {visibleBubbles.length > 0 && (
          <button
            type="button"
            onClick={dismissVisible}
            title="Dismiss all agent notes"
            aria-label="Dismiss all agent notes"
            className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.75rem" aria-hidden="true" />
          </button>
        )}
      </div>

      {!collapsed && entries.length > 0 && (
        <div className="max-h-64 space-y-2 overflow-y-auto p-2.5">
          {entries.map(({ key, item, exiting }) => {
            const { bubble, storeIndex } = item;
            return (
              <div
                key={key}
                style={bubbleMotion}
                className={cn(
                  "rounded-md border border-[var(--border)]/60 bg-[var(--secondary)]/45 p-2",
                  exiting ? "motion-exit" : "motion-enter",
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="truncate text-[0.6875rem] font-semibold text-[var(--foreground)]">
                    {bubble.agentName}
                  </span>
                  <button
                    type="button"
                    disabled={exiting}
                    onClick={() => {
                      if (!exiting) dismissThoughtBubble(storeIndex);
                    }}
                    title={`Dismiss ${bubble.agentName}`}
                    aria-label={`Dismiss ${bubble.agentName}`}
                    className="rounded p-0.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <X size="0.6875rem" aria-hidden="true" />
                  </button>
                </div>

                {bubble.agentId === "continuity" ? (
                  <ContinuityIssueChecklist content={bubble.content} compact />
                ) : (
                  <p className="whitespace-pre-wrap break-words text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                    {bubble.content}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
