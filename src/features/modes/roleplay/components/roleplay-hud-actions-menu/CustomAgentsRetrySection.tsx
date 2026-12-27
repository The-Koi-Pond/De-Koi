import { RefreshCw } from "lucide-react";
import type { AgentConfigRow } from "../../../../catalog/agents/index";
import { cn } from "../../../../../shared/lib/utils";

interface CustomAgentsRetrySectionProps {
  agents: AgentConfigRow[];
  isGenerationBusy: boolean;
  onRetryAgent: (agentType: string) => void;
  onClose: () => void;
}

export function CustomAgentsRetrySection({
  agents,
  isGenerationBusy,
  onRetryAgent,
  onClose,
}: CustomAgentsRetrySectionProps) {
  if (agents.length === 0) return null;

  return (
    <div className="border-t border-[var(--border)] px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <span className="text-[0.625rem] font-semibold text-[var(--popover-foreground)]/75">Custom agents</span>
        <span className="rounded-full bg-[var(--secondary)] px-1.5 py-px text-[0.5625rem] font-semibold text-[var(--muted-foreground)]">
          {agents.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            disabled={isGenerationBusy}
            title={isGenerationBusy ? "Agents are busy" : `Re-run ${agent.name}`}
            onClick={() => {
              onRetryAgent(agent.type);
              onClose();
            }}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)]/55 px-2 py-1 text-[0.625rem] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]/60 disabled:opacity-45"
          >
            <RefreshCw size="0.625rem" className={cn("shrink-0", isGenerationBusy && "animate-spin")} />
            <span className="truncate">{agent.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
