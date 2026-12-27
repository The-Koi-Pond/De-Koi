import { isCustomAgentConfig, type AgentConfigRow, type AgentRunRow } from "../../../../catalog/agents/index";
import type { AgentFailure } from "../../../../../shared/lib/agent-failures";

export type CustomRunEditMode = "text" | "json";

export const EMPTY_AGENT_CONFIGS: AgentConfigRow[] = [];
export const EMPTY_FAILED_TYPES: string[] = [];
export const EMPTY_FAILED_FAILURES: AgentFailure[] = [];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseAgentSettings(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isActiveAgentConfig(config: Pick<AgentConfigRow, "id" | "type">, enabledAgentTypes?: Set<string>): boolean {
  if (!enabledAgentTypes || enabledAgentTypes.size === 0) return true;
  return enabledAgentTypes.has(config.type) || enabledAgentTypes.has(config.id);
}

export function getRunnableCustomAgents(
  agentConfigs: readonly AgentConfigRow[],
  enabledAgentTypes?: Set<string>,
): AgentConfigRow[] {
  return agentConfigs.filter((config) => isCustomAgentConfig(config) && isActiveAgentConfig(config, enabledAgentTypes));
}

export function getInjectableCustomAgentTypes(
  agentConfigs: readonly AgentConfigRow[],
  enabledAgentTypes?: Set<string>,
): Set<string> {
  const types = new Set<string>();
  for (const config of agentConfigs) {
    if (!isCustomAgentConfig(config) || !isActiveAgentConfig(config, enabledAgentTypes)) continue;
    const settings = parseAgentSettings(config.settings);
    if (settings.injectAsSection === true) {
      types.add(config.type);
    }
  }
  return types;
}

export function getLatestInjectableCustomRuns(
  customAgentRuns: readonly AgentRunRow[],
  injectableTypes: ReadonlySet<string>,
): AgentRunRow[] {
  if (injectableTypes.size === 0) return [];
  const seen = new Set<string>();
  const latest: AgentRunRow[] = [];
  for (const run of customAgentRuns) {
    if (!injectableTypes.has(run.agentType) || seen.has(run.agentType)) continue;
    seen.add(run.agentType);
    latest.push(run);
  }
  return latest;
}

function getCustomAgentRunIdentity(run: {
  agentType?: string | null;
  agentId?: string | null;
  id?: string | null;
}): string {
  return run.agentType?.trim() || run.agentId?.trim() || run.id?.trim() || "custom-agent";
}

export function countUniqueTriggeredAgents(
  thoughtBubbles: readonly { agentId: string }[],
  customAgentRuns: readonly AgentRunRow[],
): number {
  const ids = new Set<string>();
  for (const bubble of thoughtBubbles) {
    ids.add(bubble.agentId);
  }
  for (const run of customAgentRuns) {
    ids.add(getCustomAgentRunIdentity(run));
  }
  return ids.size;
}

export function formatRunTime(createdAt: string): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatResultTypeLabel(resultType: string): string {
  return resultType.replace(/_/g, " ");
}

export function getRunEditMode(resultData: unknown): CustomRunEditMode {
  if (typeof resultData === "string") return "text";
  if (isPlainRecord(resultData) && typeof resultData.text === "string") return "text";
  return "json";
}

export function formatRunDraft(resultData: unknown, mode: CustomRunEditMode): string {
  if (mode === "text") {
    if (typeof resultData === "string") return resultData;
    if (isPlainRecord(resultData) && typeof resultData.text === "string") return resultData.text;
    return "";
  }
  return JSON.stringify(resultData ?? null, null, 2);
}

export function formatRunPreview(resultData: unknown): string {
  if (typeof resultData === "string") {
    const trimmed = resultData.trim();
    return trimmed || "Empty output";
  }
  if (isPlainRecord(resultData) && typeof resultData.text === "string") {
    const trimmed = resultData.text.trim();
    return trimmed || "Empty output";
  }
  if (resultData === null || resultData === undefined) {
    return "Empty output";
  }
  const formatted = JSON.stringify(resultData, null, 2);
  return formatted && formatted.trim() ? formatted : "Empty output";
}

export function parseRunDraft(
  draft: string,
  originalResultData: unknown,
  mode: CustomRunEditMode,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (mode === "text") {
    if (isPlainRecord(originalResultData)) {
      return { ok: true, value: { ...originalResultData, text: draft } };
    }
    return { ok: true, value: draft };
  }
  try {
    return { ok: true, value: JSON.parse(draft) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}
