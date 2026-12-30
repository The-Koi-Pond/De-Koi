import { useMemo, useState } from "react";
import { Bug, ChevronDown, ChevronUp, Trash2, Wrench } from "lucide-react";
import type { AgentDebugEntry, AgentResult } from "../../../../engine/contracts/types/agent";
import { cn } from "../../../../shared/lib/utils";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useUIStore } from "../../../../shared/stores/ui.store";

function formatTimestamp(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function summarizeValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ResultRow({ result }: { result: AgentResult }) {
  return (
    <div
      className={cn(
        "rounded-md border px-2 py-1.5 text-[0.625rem]",
        result.success
          ? "border-emerald-500/25 bg-emerald-500/5 text-[var(--foreground)]"
          : "border-[var(--destructive)]/30 bg-[var(--destructive)]/10 text-[var(--destructive)]",
      )}
    >
      <div className="flex items-center justify-between gap-2 font-medium">
        <span className="truncate font-mono">{result.agentType || result.agentId}</span>
        <span className="shrink-0 text-[var(--muted-foreground)]">
          {result.durationMs}ms · {result.tokensUsed} tok
        </span>
      </div>
      <div className="mt-0.5 text-[var(--muted-foreground)]">{result.type}</div>
      {result.error && <p className="mt-1 whitespace-pre-wrap break-words text-[var(--destructive)]">{result.error}</p>}
    </div>
  );
}

export function AgentDebugPanel() {
  const debugMode = useUIStore((s) => s.debugMode);
  const debugLog = useAgentStore((s) => s.debugLog);
  const lastResults = useAgentStore((s) => s.lastResults);
  const clearDebugLog = useAgentStore((s) => s.clearDebugLog);
  const [expanded, setExpanded] = useState(false);

  const grouped = useMemo(() => {
    const setup: AgentDebugEntry[] = [];
    const results: AgentDebugEntry[] = [];
    const tools: AgentDebugEntry[] = [];
    const details: AgentDebugEntry[] = [];

    for (const entry of debugLog) {
      if (entry.agents && entry.agents.length > 0) {
        setup.push(entry);
      } else if (entry.results && entry.results.length > 0) {
        results.push(entry);
      } else if (entry.toolCall || entry.toolResult) {
        tools.push(entry);
      } else {
        details.push(entry);
      }
    }

    const fallbackResults = results.length === 0 ? Array.from(lastResults.values()) : [];
    return { setup, results, tools, details, fallbackResults };
  }, [debugLog, lastResults]);

  if (!debugMode || (debugLog.length === 0 && lastResults.size === 0)) {
    return null;
  }

  const totalCount = debugLog.length || lastResults.size;

  return (
    <aside
      aria-label="Agent debug log"
      className="fixed bottom-96 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)]/95 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/60 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-[var(--foreground)]"
        >
          <Bug size="0.8125rem" className="shrink-0 text-amber-400" aria-hidden="true" />
          <span className="truncate">Agent Debug</span>
          <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
            {totalCount}
          </span>
          {expanded ? (
            <ChevronDown size="0.8125rem" className="ml-auto shrink-0 text-[var(--muted-foreground)]" />
          ) : (
            <ChevronUp size="0.8125rem" className="ml-auto shrink-0 text-[var(--muted-foreground)]" />
          )}
        </button>
        <button
          type="button"
          onClick={clearDebugLog}
          title="Clear agent debug log"
          aria-label="Clear agent debug log"
          className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <Trash2 size="0.75rem" aria-hidden="true" />
        </button>
      </div>

      {expanded && (
        <div className="max-h-72 space-y-3 overflow-y-auto p-3 text-[0.6875rem]">
          {grouped.setup.length > 0 && (
            <section className="space-y-1.5">
              <h4 className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Setup
              </h4>
              {grouped.setup.map((entry, idx) => (
                <div
                  key={`setup-${entry.timestamp}-${idx}`}
                  className="rounded-md border border-[var(--border)]/60 bg-[var(--secondary)]/40 p-2 text-[0.625rem]"
                >
                  <div className="flex items-center justify-between gap-2 text-[var(--muted-foreground)]">
                    <span className="font-mono font-medium text-[var(--foreground)]">{entry.phase}</span>
                    <span>{formatTimestamp(entry.timestamp)}</span>
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {entry.agents?.map((agent) => (
                      <li key={`${agent.type}-${agent.model}`} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[var(--foreground)]">{agent.name}</span>
                        <span className="truncate font-mono text-[var(--muted-foreground)]">
                          {agent.model} · {agent.maxTokens}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {grouped.tools.length > 0 && (
            <section className="space-y-1.5">
              <h4 className="flex items-center gap-1 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                <Wrench size="0.625rem" aria-hidden="true" />
                Tool Calls
              </h4>
              {grouped.tools.map((entry, idx) => {
                const denied = entry.toolCall?.allowed === false;
                const failed = entry.toolResult?.success === false;
                return (
                  <div
                    key={`tool-${entry.timestamp}-${idx}`}
                    className={cn(
                      "rounded-md border p-2 text-[0.625rem]",
                      denied || failed
                        ? "border-[var(--destructive)]/40 bg-[var(--destructive)]/10"
                        : "border-[var(--border)]/60 bg-[var(--secondary)]/40",
                    )}
                  >
                    {entry.toolCall && (
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <code className="truncate font-mono font-semibold text-[var(--foreground)]">
                            {entry.toolCall.name}
                          </code>
                          <span
                            className={cn(
                              "shrink-0 rounded px-1 py-0.5 font-medium",
                              denied
                                ? "bg-[var(--destructive)]/20 text-[var(--destructive)]"
                                : "bg-emerald-500/15 text-emerald-400",
                            )}
                          >
                            {denied ? "denied" : "call"}
                          </span>
                        </div>
                        {entry.toolCall.arguments && (
                          <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-1 font-mono text-[0.625rem] text-[var(--muted-foreground)]">
                            {entry.toolCall.arguments}
                          </pre>
                        )}
                      </div>
                    )}
                    {entry.toolResult && (
                      <div className={cn(entry.toolCall && "mt-1.5 border-t border-[var(--border)]/40 pt-1.5")}>
                        <div className="flex items-center justify-between gap-2">
                          <code className="truncate font-mono font-semibold text-[var(--foreground)]">
                            {entry.toolResult.name}
                          </code>
                          <span
                            className={cn(
                              "shrink-0 rounded px-1 py-0.5 font-medium",
                              failed
                                ? "bg-[var(--destructive)]/20 text-[var(--destructive)]"
                                : "bg-emerald-500/15 text-emerald-400",
                            )}
                          >
                            {failed ? "failed" : "ok"}
                          </span>
                        </div>
                        {entry.toolResult.result && (
                          <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-1 font-mono text-[0.625rem] text-[var(--muted-foreground)]">
                            {entry.toolResult.result}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {(grouped.results.length > 0 || grouped.fallbackResults.length > 0) && (
            <section className="space-y-1.5">
              <h4 className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Results
              </h4>
              {grouped.results.map((entry, idx) => (
                <div key={`results-${entry.timestamp}-${idx}`} className="space-y-1">
                  <div className="flex items-center justify-between text-[0.625rem] text-[var(--muted-foreground)]">
                    <span className="font-mono">{entry.phase}</span>
                    <span>{formatTimestamp(entry.timestamp)}</span>
                  </div>
                  {entry.results?.map((result, rIdx) => (
                    <ResultRow key={`${result.agentId}-${result.type}-${rIdx}`} result={result} />
                  ))}
                </div>
              ))}
              {grouped.fallbackResults.map((result, idx) => (
                <ResultRow key={`fallback-${result.agentId}-${idx}`} result={result} />
              ))}
            </section>
          )}

          {grouped.details.length > 0 && (
            <section className="space-y-1.5">
              <h4 className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Events
              </h4>
              {grouped.details.map((entry, idx) => (
                <div
                  key={`detail-${entry.timestamp}-${idx}`}
                  className={cn(
                    "rounded-md border px-2 py-1.5 text-[0.625rem]",
                    entry.level === "error"
                      ? "border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-[var(--destructive)]"
                      : entry.level === "warn"
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                        : "border-[var(--border)]/60 bg-[var(--secondary)]/30 text-[var(--foreground)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-[var(--muted-foreground)]">
                    <span className="truncate font-mono">{entry.phase}</span>
                    <span className="shrink-0">{formatTimestamp(entry.timestamp)}</span>
                  </div>
                  {entry.message && <p className="mt-0.5 whitespace-pre-wrap break-words">{entry.message}</p>}
                  {entry.args && entry.args.length > 0 && (
                    <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-1 font-mono text-[0.625rem] text-[var(--muted-foreground)]">
                      {entry.args.map(summarizeValue).join("\n")}
                    </pre>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
