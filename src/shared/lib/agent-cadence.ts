export interface AgentRunIntervalMeta {
  label: string;
  unit: string;
  help: string;
  defaultValue: number;
  max: number;
}

const CUSTOM_AGENT_CADENCE_META: AgentRunIntervalMeta = {
  label: "Trigger Cadence",
  unit: "user messages",
  help: "How many user messages should pass since this custom agent last ran before it triggers again. Set to 1 to run whenever its phase runs.",
  defaultValue: 1,
  max: 200,
};

const BUILT_IN_RUN_INTERVAL_META: Readonly<Record<string, AgentRunIntervalMeta>> = {
  illustrator: {
    label: "Run Interval",
    unit: "assistant messages",
    help: "How many assistant messages should pass before the Illustrator is allowed to create another image.",
    defaultValue: 5,
    max: 100,
  },
  "lorebook-keeper": {
    label: "Run Interval",
    unit: "assistant messages",
    help: "How many assistant messages should pass between Lorebook Keeper updates.",
    defaultValue: 8,
    max: 100,
  },
  "card-evolution-auditor": {
    label: "Run Interval",
    unit: "assistant messages",
    help: "How many assistant messages should pass between Card Evolution Auditor runs.",
    defaultValue: 8,
    max: 100,
  },
  "chat-summary": {
    label: "Triggers After",
    unit: "user messages",
    help: "How many user messages should pass before the Automated Chat Summary updates again.",
    defaultValue: 5,
    max: 200,
  },
};

export function getAgentRunIntervalMeta(agentType: string, isBuiltIn = true): AgentRunIntervalMeta | null {
  const builtInMeta = BUILT_IN_RUN_INTERVAL_META[agentType];
  if (builtInMeta) return builtInMeta;
  if (!isBuiltIn) return CUSTOM_AGENT_CADENCE_META;
  return null;
}

export function getCadenceInputValue(value: number | ""): string {
  if (value === "") return "";
  if (value === 1) return "Every run";
  return String(value);
}

export function parseCadenceInputValue(raw: string, fallback: number, max: number): number {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized === "every" || normalized === "every run") return 1;
  const parsed = parseInt(normalized, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(max, parsed));
}

export function parseOptionalCadenceInputValue(raw: string, max: number): number | "" {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return parseCadenceInputValue(trimmed, 1, max);
}

export function stepCadenceValue(current: number | "", delta: number, max: number): number {
  const base = current === "" ? 1 : current;
  return Math.max(1, Math.min(max, base + delta));
}
