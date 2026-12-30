import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, RefreshCw, Save } from "lucide-react";
import { BUILT_IN_AGENTS } from "../../../../engine/contracts/types/agent";
import type { Message } from "../../../../engine/contracts/types/chat";
import { HelpTooltip } from "../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../shared/lib/utils";
import type { AgentConfigRow } from "../../../catalog/agents/index";
import { chatKeys, useUpdateMessageExtra } from "../../../catalog/chats/index";
import { useGenerate } from "../../../runtime/generation/index";

interface VisibleContextInjection {
  agentType: string;
  agentName?: string;
  text: string;
}

const RETIRED_INJECTION_AGENT_TYPES = new Set(["narrative-craft", "prose-guardian", "director", "secret-plot-driver"]);

const NON_RERUNNABLE_INJECTION_TYPES = new Set(["knowledge-retrieval", "knowledge-router"]);

function parseMessageExtra(extra: unknown): Record<string, unknown> | null {
  if (!extra) return null;
  if (typeof extra === "string") {
    try {
      const parsed: unknown = JSON.parse(extra);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : null;
}

export function normalizeVisibleContextInjections(raw: unknown): VisibleContextInjection[] {
  if (!Array.isArray(raw)) return [];
  const result: VisibleContextInjection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.agentType !== "string" || typeof record.text !== "string") continue;
    if (RETIRED_INJECTION_AGENT_TYPES.has(record.agentType)) continue;
    result.push({
      agentType: record.agentType,
      ...(typeof record.agentName === "string" ? { agentName: record.agentName } : {}),
      text: record.text,
    });
  }
  return result;
}

interface ContextInjectionPanelProps {
  chatId: string | null;
  messages?: Message[];
  isAgentProcessing: boolean;
  isGenerationBusy?: boolean;
  agentConfigs?: AgentConfigRow[];
  enabledAgentTypes?: Set<string>;
}

export function ContextInjectionPanel({
  chatId,
  messages,
  isAgentProcessing,
  isGenerationBusy = isAgentProcessing,
  agentConfigs,
  enabledAgentTypes: _enabledAgentTypes,
}: ContextInjectionPanelProps) {
  const queryClient = useQueryClient();
  const { retryAgents } = useGenerate();
  const updateExtra = useUpdateMessageExtra(chatId);

  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [rerunningType, setRerunningType] = useState<string | null>(null);
  const [savedType, setSavedType] = useState<string | null>(null);
  const savedTimerRef = useRef<number | null>(null);

  const target = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "assistant") {
        return messages[index]!;
      }
    }
    return null;
  }, [messages]);

  const injections = useMemo(() => {
    if (!target) return [];
    const parsedExtra = parseMessageExtra(target.extra);
    return normalizeVisibleContextInjections(parsedExtra?.contextInjections);
  }, [target]);

  useEffect(() => {
    setExpanded({});
  }, [target?.id]);

  useEffect(() => {
    setDrafts(Object.fromEntries(injections.map((entry) => [entry.agentType, entry.text])));
  }, [injections, target?.id]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  if (!chatId) return null;

  const resolveLabel = (entry: VisibleContextInjection): string => {
    const explicit = entry.agentName?.trim();
    if (explicit) return explicit;
    const configured = agentConfigs?.find((config) => config.type === entry.agentType)?.name?.trim();
    if (configured) return configured;
    const builtIn = BUILT_IN_AGENTS.find((agent) => agent.id === entry.agentType)?.name;
    if (builtIn) return builtIn;
    return entry.agentType;
  };

  const handleRerun = async (agentType: string) => {
    if (!target || isGenerationBusy || rerunningType !== null) return;
    setRerunningType(agentType);
    try {
      await retryAgents(chatId, [agentType], { forMessageId: target.id });
      await queryClient.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
    } finally {
      setRerunningType(null);
    }
  };

  const handleSave = (agentType: string) => {
    if (!target) return;
    const nextList = injections.map((entry) =>
      entry.agentType === agentType ? { ...entry, text: drafts[agentType] ?? entry.text } : entry,
    );
    updateExtra.mutate(
      {
        messageId: target.id,
        extra: { contextInjections: nextList },
      },
      {
        onSuccess: () => {
          if (savedTimerRef.current !== null) {
            window.clearTimeout(savedTimerRef.current);
          }
          setSavedType(agentType);
          savedTimerRef.current = window.setTimeout(() => {
            setSavedType(null);
            savedTimerRef.current = null;
          }, 1500);
        },
      },
    );
  };

  return (
    <div className="border-b border-[var(--border)] px-2.5 py-2">
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-[0.625rem] font-semibold text-[var(--popover-foreground)]/85 transition-colors hover:text-[var(--popover-foreground)]"
        >
          {open ? (
            <ChevronDown size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          ) : (
            <ChevronRight size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          )}
          <span className="truncate">Cached prompt injections</span>
          {injections.length > 0 && (
            <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.5625rem] font-semibold leading-none text-[var(--muted-foreground)]">
              {injections.length}
            </span>
          )}
        </button>

        <HelpTooltip
          side="left"
          wide
          text="Specialist agent notes cached on the latest assistant message and injected into the next prompt. Expand any entry to edit or re-run it."
        />
      </div>

      {open && (
        <div className="mt-2 space-y-1.5">
          {!target ? (
            <p className="py-1.5 text-center text-[0.625rem] text-[var(--muted-foreground)]">
              No assistant message loaded yet.
            </p>
          ) : injections.length === 0 ? (
            <p className="py-1.5 text-center text-[0.625rem] text-[var(--muted-foreground)]">
              No cached injections on this assistant message yet.
            </p>
          ) : (
            injections.map((entry) => {
              const label = resolveLabel(entry);
              const draft = drafts[entry.agentType] ?? entry.text;
              const isDirty = draft !== entry.text;
              const isExpanded = Boolean(expanded[entry.agentType]);
              const canRerun = !NON_RERUNNABLE_INJECTION_TYPES.has(entry.agentType);
              const isRerunning = rerunningType === entry.agentType;
              const isSaved = savedType === entry.agentType;

              return (
                <div
                  key={entry.agentType}
                  className="rounded-lg border border-[var(--border)] bg-[var(--card)]/55 p-1.5"
                >
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) => ({
                          ...prev,
                          [entry.agentType]: !prev[entry.agentType],
                        }))
                      }
                      aria-expanded={isExpanded}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left text-[0.625rem] font-medium text-[var(--popover-foreground)]"
                    >
                      {isExpanded ? (
                        <ChevronDown
                          size="0.6875rem"
                          className="shrink-0 text-[var(--muted-foreground)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          size="0.6875rem"
                          className="shrink-0 text-[var(--muted-foreground)]"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">{label}</span>
                      {isDirty && (
                        <span
                          title="Unsaved changes"
                          aria-label="Unsaved changes"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                        />
                      )}
                    </button>

                    {canRerun && (
                      <button
                        type="button"
                        onClick={() => void handleRerun(entry.agentType)}
                        disabled={isGenerationBusy || rerunningType !== null}
                        title={`Re-run ${label}`}
                        aria-label={`Re-run ${label}`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40"
                      >
                        <RefreshCw size="0.625rem" className={cn(isRerunning && "animate-spin")} aria-hidden="true" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSave(entry.agentType)}
                      disabled={updateExtra.isPending}
                      title={`Save ${label}`}
                      aria-label={`Save ${label}`}
                      className={cn(
                        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors disabled:opacity-40",
                        isSaved
                          ? "text-emerald-400"
                          : isDirty
                            ? "text-[var(--primary)] hover:bg-[var(--primary)]/15"
                            : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                      )}
                    >
                      {isSaved ? (
                        <Check size="0.625rem" aria-hidden="true" />
                      ) : (
                        <Save size="0.625rem" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {isExpanded && (
                    <textarea
                      rows={4}
                      spellCheck={false}
                      value={draft}
                      onChange={(event) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [entry.agentType]: event.target.value,
                        }))
                      }
                      aria-label={`${label} cached injection`}
                      className="mt-1.5 w-full resize-y rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 font-mono text-[0.625rem] leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60"
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
