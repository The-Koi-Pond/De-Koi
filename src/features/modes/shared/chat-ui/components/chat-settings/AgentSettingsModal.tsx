import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { DEFAULT_AGENT_PROMPTS } from "../../../../../../engine/contracts/constants/agent-prompts";
import { MUSIC_DJ_MINI_PLAYER_MODULE_ID } from "../../../../../../engine/contracts/constants/core-modules";
import {
  DEFAULT_AGENT_CONTEXT_SIZE,
  DEFAULT_AGENT_MAX_TOKENS,
  DEFAULT_AGENT_TOOLS,
  getDefaultBuiltInAgentSettings,
  MAX_AGENT_MAX_TOKENS,
  MIN_AGENT_MAX_TOKENS,
} from "../../../../../../engine/contracts/types/agent";
import { coreModulesApi } from "../../../../../../shared/api/core-modules-api";
import { Modal } from "../../../../../../shared/components/ui/Modal";
import {
  getAgentRunIntervalMeta,
  getCadenceInputValue,
  parseCadenceInputValue,
  stepCadenceValue,
} from "../../../../../../shared/lib/agent-cadence";
import { showAlertDialog } from "../../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { useCreateAgent, useUpdateAgent } from "../../../../../catalog/agents/index";
import { parseAgentSettingsObject, type DrawerAgentItem } from "./chat-settings-helpers";

interface AgentSettingsModalProps {
  open: boolean;
  mode: "add" | "edit";
  agent: DrawerAgentItem | null;
  activeAgentIds: string[];
  onClose: () => void;
  onSaveActiveAgentIds: (nextIds: string[]) => Promise<void>;
}

export function AgentSettingsModal({
  open,
  mode,
  agent,
  activeAgentIds,
  onClose,
  onSaveActiveAgentIds,
}: AgentSettingsModalProps) {
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();

  const [contextSize, setContextSize] = useState<number>(DEFAULT_AGENT_CONTEXT_SIZE);
  const [maxTokensInput, setMaxTokensInput] = useState<string>(String(DEFAULT_AGENT_MAX_TOKENS));
  const [runIntervalValue, setRunIntervalValue] = useState<number | "">(1);
  const [cadenceFocused, setCadenceFocused] = useState(false);
  const [savingAgentSettings, setSavingAgentSettings] = useState(false);

  const runIntervalMeta = agent ? getAgentRunIntervalMeta(agent.id, agent.builtIn) : null;

  useEffect(() => {
    if (!open || !agent) return;
    const defaults = agent.builtIn ? getDefaultBuiltInAgentSettings(agent.id) : {};
    const parsed = parseAgentSettingsObject(agent.config?.settings);
    const merged = { ...defaults, ...parsed };

    const rawContext = Number(merged.contextSize);
    setContextSize(
      Number.isFinite(rawContext) ? Math.max(1, Math.min(200, Math.trunc(rawContext))) : DEFAULT_AGENT_CONTEXT_SIZE,
    );

    const rawMaxTokens = Number(merged.maxTokens);
    const normalizedMaxTokens = Number.isFinite(rawMaxTokens)
      ? Math.max(MIN_AGENT_MAX_TOKENS, Math.min(MAX_AGENT_MAX_TOKENS, Math.trunc(rawMaxTokens)))
      : DEFAULT_AGENT_MAX_TOKENS;
    setMaxTokensInput(String(normalizedMaxTokens));

    if (runIntervalMeta) {
      const rawInterval = Number(merged.runInterval);
      setRunIntervalValue(
        Number.isFinite(rawInterval)
          ? Math.max(1, Math.min(runIntervalMeta.max, Math.trunc(rawInterval)))
          : runIntervalMeta.defaultValue,
      );
    } else {
      setRunIntervalValue(1);
    }
    setCadenceFocused(false);
  }, [agent, open, runIntervalMeta]);

  const clampMaxTokens = (raw: string): number => {
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return DEFAULT_AGENT_MAX_TOKENS;
    return Math.max(MIN_AGENT_MAX_TOKENS, Math.min(MAX_AGENT_MAX_TOKENS, parsed));
  };

  const handleClose = () => {
    if (savingAgentSettings) return;
    onClose();
  };

  const handleConfirm = async () => {
    if (!agent || savingAgentSettings) return;
    setSavingAgentSettings(true);
    try {
      const defaults = agent.builtIn ? getDefaultBuiltInAgentSettings(agent.id) : {};
      const existing = parseAgentSettingsObject(agent.config?.settings);
      const normalizedMaxTokens = clampMaxTokens(maxTokensInput);
      const nextSettings: Record<string, unknown> = {
        ...defaults,
        ...existing,
        contextSize: Math.max(1, Math.min(200, Math.trunc(contextSize))),
        maxTokens: normalizedMaxTokens,
      };
      if (runIntervalMeta) {
        const parsedInterval = parseCadenceInputValue(
          String(runIntervalValue),
          runIntervalMeta.defaultValue,
          runIntervalMeta.max,
        );
        nextSettings.runInterval = parsedInterval;
      }
      if (agent.builtIn && !Array.isArray(nextSettings.enabledTools)) {
        const defaultTools = DEFAULT_AGENT_TOOLS[agent.id];
        if (Array.isArray(defaultTools)) {
          nextSettings.enabledTools = [...defaultTools];
        }
      }

      if (agent.config) {
        await updateAgent.mutateAsync({
          id: agent.config.id,
          settings: JSON.stringify(nextSettings),
        });
      } else {
        await createAgent.mutateAsync({
          type: agent.id,
          name: agent.name,
          description: agent.description,
          phase: agent.phase,
          enabled: true,
          connectionId: null,
          promptTemplate: DEFAULT_AGENT_PROMPTS[agent.id] ?? "",
          settings: JSON.stringify(nextSettings),
        });
      }

      if (mode === "add") {
        const nextIds = Array.from(new Set([...activeAgentIds, agent.id]));
        await onSaveActiveAgentIds(nextIds);

        if (agent.id === "music-dj") {
          const moduleSettings = await coreModulesApi.settings.get().catch(() => null);
          const enabledMap = moduleSettings?.enabled ?? {};
          if (enabledMap[MUSIC_DJ_MINI_PLAYER_MODULE_ID] !== true) {
            await showAlertDialog({
              title: "Turn On Music Player",
              message:
                "Enable the Music Player module in Settings > Modules so playback controls appear when the Music DJ agent runs.",
            });
          }
        }
      }

      onClose();
    } catch (error) {
      await showAlertDialog({
        title: "Agent Settings Error",
        message: toUserMessage(error, { fallback: "Could not save agent settings. Please try again." }),
        tone: "destructive",
      });
    } finally {
      setSavingAgentSettings(false);
    }
  };

  const handleCadenceKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!runIntervalMeta) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setRunIntervalValue((prev) => stepCadenceValue(prev, 1, runIntervalMeta.max));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setRunIntervalValue((prev) => stepCadenceValue(prev, -1, runIntervalMeta.max));
    }
  };

  const modalTitle = agent ? (mode === "add" ? `Add ${agent.name}` : `${agent.name} Settings`) : "Agent Settings";

  return (
    <Modal open={open && !!agent} onClose={handleClose} title={modalTitle} width="max-w-lg">
      {agent && (
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">{agent.name}</span>
              <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium capitalize text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                {agent.builtIn ? agent.category : "custom"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{agent.description}</p>
          </div>

          <div className="space-y-3 rounded-lg bg-[var(--secondary)]/60 p-3 ring-1 ring-[var(--border)]">
            <h4 className="text-xs font-semibold text-[var(--foreground)]">Agent Budget</h4>

            {agent.id === "chat-summary" ? (
              <p className="rounded-md bg-[var(--background)] px-3 py-2 text-[0.6875rem] text-[var(--muted-foreground)]">
                Chat Summary context size is managed in the Chat Summary panel after you add the agent.
              </p>
            ) : (
              <label className="flex items-center justify-between gap-3">
                <div>
                  <span className="block text-xs font-medium text-[var(--foreground)]">Context Size</span>
                  <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
                    Recent messages included (1–200)
                  </span>
                </div>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={contextSize}
                  onChange={(event) => {
                    const parsed = parseInt(event.target.value, 10);
                    if (Number.isFinite(parsed)) {
                      setContextSize(Math.max(1, Math.min(200, parsed)));
                    }
                  }}
                  className="w-24 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
                />
              </label>
            )}

            <label className="flex items-center justify-between gap-3">
              <div>
                <span className="block text-xs font-medium text-[var(--foreground)]">Max Output Tokens</span>
                <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
                  {MIN_AGENT_MAX_TOKENS}–{MAX_AGENT_MAX_TOKENS} tokens
                </span>
              </div>
              <input
                type="number"
                min={1}
                max={MAX_AGENT_MAX_TOKENS}
                value={maxTokensInput}
                onChange={(event) => setMaxTokensInput(event.target.value)}
                onBlur={() => setMaxTokensInput(String(clampMaxTokens(maxTokensInput)))}
                className="w-24 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
              />
            </label>

            {runIntervalMeta && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="block text-xs font-medium text-[var(--foreground)]">{runIntervalMeta.label}</span>
                    <span className="block text-[0.625rem] text-[var(--muted-foreground)]">{runIntervalMeta.help}</span>
                  </div>
                  {agent.builtIn ? (
                    <input
                      type="number"
                      min={1}
                      max={runIntervalMeta.max}
                      value={runIntervalValue === "" ? "" : runIntervalValue}
                      onChange={(event) => {
                        const parsed = parseInt(event.target.value, 10);
                        if (Number.isFinite(parsed)) {
                          setRunIntervalValue(Math.max(1, Math.min(runIntervalMeta.max, parsed)));
                        } else if (event.target.value === "") {
                          setRunIntervalValue("");
                        }
                      }}
                      onBlur={() => {
                        if (runIntervalValue === "") setRunIntervalValue(runIntervalMeta.defaultValue);
                      }}
                      className="w-24 shrink-0 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
                    />
                  ) : (
                    <div className="flex shrink-0 items-center gap-1">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={cadenceFocused ? String(runIntervalValue) : getCadenceInputValue(runIntervalValue)}
                        onFocus={(event) => {
                          setCadenceFocused(true);
                          event.currentTarget.select();
                        }}
                        onBlur={() => {
                          setCadenceFocused(false);
                          setRunIntervalValue(
                            parseCadenceInputValue(
                              String(runIntervalValue),
                              runIntervalMeta.defaultValue,
                              runIntervalMeta.max,
                            ),
                          );
                        }}
                        onChange={(event) => {
                          const raw = event.target.value;
                          if (raw.trim() === "") {
                            setRunIntervalValue("");
                          } else {
                            setRunIntervalValue(
                              parseCadenceInputValue(raw, runIntervalMeta.defaultValue, runIntervalMeta.max),
                            );
                          }
                        }}
                        onKeyDown={handleCadenceKeyDown}
                        className="w-24 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
                      />
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          aria-label="Increase trigger cadence"
                          onClick={() => setRunIntervalValue((prev) => stepCadenceValue(prev, 1, runIntervalMeta.max))}
                          className="flex h-4 w-5 items-center justify-center rounded bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                        >
                          <ChevronUp size="0.625rem" />
                        </button>
                        <button
                          type="button"
                          aria-label="Decrease trigger cadence"
                          onClick={() => setRunIntervalValue((prev) => stepCadenceValue(prev, -1, runIntervalMeta.max))}
                          className="flex h-4 w-5 items-center justify-center rounded bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                        >
                          <ChevronDown size="0.625rem" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={savingAgentSettings}
              onClick={handleClose}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingAgentSettings}
              onClick={() => void handleConfirm()}
              className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90 disabled:opacity-40"
            >
              {savingAgentSettings ? "Saving..." : mode === "add" ? "Add Agent" : "Save Settings"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
