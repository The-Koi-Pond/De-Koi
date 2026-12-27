import { useEffect, useMemo, useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { Message } from "../../../../../engine/contracts/types/chat";
import { toAgentFailure, type AgentFailure } from "../../../../../shared/lib/agent-failures";
import { cn } from "../../../../../shared/lib/utils";
import { ContinuityIssueChecklist } from "../../../../catalog/agents/activity";
import type { AgentConfigRow, AgentRunRow } from "../../../../catalog/agents/index";
import { ContextInjectionPanel } from "../ContextInjectionPanel";
import { ActionsMenuFooter } from "./ActionsMenuFooter";
import {
  countUniqueTriggeredAgents,
  EMPTY_AGENT_CONFIGS,
  EMPTY_FAILED_FAILURES,
  EMPTY_FAILED_TYPES,
  getInjectableCustomAgentTypes,
  getLatestInjectableCustomRuns,
  getRunnableCustomAgents,
} from "./custom-agent-menu-helpers";
import { CustomAgentRunsSection } from "./CustomAgentRunsSection";
import { CustomAgentsRetrySection } from "./CustomAgentsRetrySection";

type MenuTab = "activity" | "injections";

interface ThoughtBubbleItem {
  agentId: string;
  agentName: string;
  content: string;
  timestamp: number;
}

interface RoleplayHUDActionsMenuProps {
  chatId: string;
  injectionSourceMessages?: Message[];
  isAgentProcessing: boolean;
  isGenerationBusy?: boolean;
  thoughtBubbles: ThoughtBubbleItem[];
  clearThoughtBubbles: () => void;
  dismissThoughtBubble: (index: number) => void;
  customAgentRuns: AgentRunRow[];
  customAgentRunsLoading: boolean;
  agentConfigs?: AgentConfigRow[];
  enabledAgentTypes?: Set<string>;
  showEcho: boolean;
  echoChamberOpen: boolean;
  toggleEchoChamber: (chatId?: string | null) => void;
  echoMessageCount: number;
  clearTrackerState: () => void;
  onRetriggerTrackers?: () => void;
  onRetryFailedAgents?: () => void;
  onRetryAgent?: (agentType: string) => void;
  failedAgentTypes?: string[];
  failedAgentFailures?: AgentFailure[];
  onClose: () => void;
  showInjectionsTab?: boolean;
}

export function RoleplayHUDActionsMenu({
  chatId,
  injectionSourceMessages,
  isAgentProcessing,
  isGenerationBusy = isAgentProcessing,
  thoughtBubbles,
  clearThoughtBubbles,
  dismissThoughtBubble,
  customAgentRuns,
  customAgentRunsLoading,
  agentConfigs = EMPTY_AGENT_CONFIGS,
  enabledAgentTypes,
  showEcho,
  echoChamberOpen,
  toggleEchoChamber,
  echoMessageCount,
  clearTrackerState,
  onRetriggerTrackers,
  onRetryFailedAgents,
  onRetryAgent,
  failedAgentTypes = EMPTY_FAILED_TYPES,
  failedAgentFailures = EMPTY_FAILED_FAILURES,
  onClose,
  showInjectionsTab = false,
}: RoleplayHUDActionsMenuProps) {
  const [activeTab, setActiveTab] = useState<MenuTab>("activity");

  useEffect(() => {
    if (!showInjectionsTab && activeTab === "injections") {
      setActiveTab("activity");
    }
  }, [activeTab, showInjectionsTab]);

  const runnableCustomAgents = useMemo(
    () => getRunnableCustomAgents(agentConfigs, enabledAgentTypes),
    [agentConfigs, enabledAgentTypes],
  );

  const injectableCustomAgentTypes = useMemo(
    () => getInjectableCustomAgentTypes(agentConfigs, enabledAgentTypes),
    [agentConfigs, enabledAgentTypes],
  );

  const hasActiveCustomPromptAgent = injectableCustomAgentTypes.size > 0;

  const injectableCustomRuns = useMemo(
    () => getLatestInjectableCustomRuns(customAgentRuns, injectableCustomAgentTypes),
    [customAgentRuns, injectableCustomAgentTypes],
  );

  const uniqueAgentCount = useMemo(
    () => countUniqueTriggeredAgents(thoughtBubbles, customAgentRuns),
    [thoughtBubbles, customAgentRuns],
  );

  const displayedFailures = useMemo(() => {
    if (failedAgentFailures.length > 0) return failedAgentFailures;
    return failedAgentTypes.map((agentType) => toAgentFailure({ agentType }));
  }, [failedAgentFailures, failedAgentTypes]);

  const hasActivity =
    isAgentProcessing ||
    thoughtBubbles.length > 0 ||
    customAgentRuns.length > 0 ||
    customAgentRunsLoading ||
    (Boolean(onRetryAgent) && runnableCustomAgents.length > 0);

  const showTrackerActions = activeTab === "activity";
  const showRetryFailedAction = Boolean((onRetryFailedAgents || onRetryAgent) && failedAgentTypes.length > 0);
  const showFooter = showEcho || showTrackerActions || showRetryFailedAction;

  return (
    <div className="flex flex-col text-[var(--popover-foreground)]">
      {showInjectionsTab && (
        <div className="border-b border-[var(--border)] p-1.5">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--secondary)]/60 p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab("activity")}
              className={cn(
                "rounded-md px-2 py-1 text-[0.625rem] font-semibold transition-colors",
                activeTab === "activity"
                  ? "bg-[var(--card)] text-[var(--popover-foreground)] shadow-xs"
                  : "text-[var(--muted-foreground)] hover:text-[var(--popover-foreground)]",
              )}
            >
              Activity
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("injections")}
              className={cn(
                "rounded-md px-2 py-1 text-[0.625rem] font-semibold transition-colors",
                activeTab === "injections"
                  ? "bg-[var(--card)] text-[var(--popover-foreground)] shadow-xs"
                  : "text-[var(--muted-foreground)] hover:text-[var(--popover-foreground)]",
              )}
            >
              Injections
            </button>
          </div>
        </div>
      )}

      {activeTab === "activity" && (
        <div>
          {isAgentProcessing && (
            <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2.5 py-2 text-[0.625rem] font-medium text-[var(--primary)]">
              <Sparkles size="0.75rem" className="shrink-0 animate-pulse" />
              <span>Agents thinking...</span>
            </div>
          )}

          {!hasActivity && (
            <div className="px-3 py-5 text-center text-[0.625rem] text-[var(--muted-foreground)]">
              No agent activity yet
            </div>
          )}

          {thoughtBubbles.length > 0 && (
            <div className="px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[0.625rem] font-semibold text-[var(--popover-foreground)]/75">
                  {uniqueAgentCount} {uniqueAgentCount === 1 ? "agent" : "agents"} triggered
                </span>
                <button
                  type="button"
                  onClick={clearThoughtBubbles}
                  className="text-[0.625rem] font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--popover-foreground)]"
                >
                  Clear all
                </button>
              </div>
              <div className="space-y-1.5">
                {thoughtBubbles.map((bubble, index) => (
                  <div
                    key={`${bubble.agentId}-${bubble.timestamp}`}
                    className="relative rounded-lg border border-[var(--border)] bg-[var(--card)]/55 p-2"
                  >
                    <button
                      type="button"
                      onClick={() => dismissThoughtBubble(index)}
                      aria-label={`Dismiss ${bubble.agentName}`}
                      title={`Dismiss ${bubble.agentName}`}
                      className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]/60 hover:text-[var(--accent-foreground)]"
                    >
                      <X size="0.625rem" />
                    </button>
                    <p className="pr-5 text-[0.625rem] font-semibold text-[var(--popover-foreground)]">
                      {bubble.agentName}
                    </p>
                    <div className="mt-1">
                      {bubble.agentId === "continuity" ? (
                        <ContinuityIssueChecklist content={bubble.content} compact />
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-[0.625rem] leading-relaxed text-[var(--popover-foreground)]/80">
                          {bubble.content}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(customAgentRuns.length > 0 || customAgentRunsLoading) && (
            <CustomAgentRunsSection
              title="Custom outputs"
              runs={customAgentRuns}
              loading={customAgentRunsLoading}
              countMode="all"
              onRetryAgent={onRetryAgent}
              retryBusy={isGenerationBusy}
              onClose={onClose}
            />
          )}

          {onRetryAgent && runnableCustomAgents.length > 0 && (
            <CustomAgentsRetrySection
              agents={runnableCustomAgents}
              isGenerationBusy={isGenerationBusy}
              onRetryAgent={onRetryAgent}
              onClose={onClose}
            />
          )}
        </div>
      )}

      {activeTab === "injections" && showInjectionsTab && (
        <div>
          <ContextInjectionPanel
            chatId={chatId}
            messages={injectionSourceMessages}
            isAgentProcessing={isAgentProcessing}
            isGenerationBusy={isGenerationBusy}
            agentConfigs={agentConfigs}
            enabledAgentTypes={enabledAgentTypes}
          />
          {hasActiveCustomPromptAgent && (
            <CustomAgentRunsSection
              title="Custom prompt sections"
              runs={injectableCustomRuns}
              loading={customAgentRunsLoading}
              emptyText="No saved prompt-section output yet."
              countMode="latest"
              collapsible
              onRetryAgent={onRetryAgent}
              retryBusy={isGenerationBusy}
              onClose={onClose}
            />
          )}
        </div>
      )}

      {showFooter && (
        <ActionsMenuFooter
          chatId={chatId}
          isGenerationBusy={isGenerationBusy}
          showEcho={showEcho}
          echoChamberOpen={echoChamberOpen}
          toggleEchoChamber={toggleEchoChamber}
          echoMessageCount={echoMessageCount}
          showTrackerActions={showTrackerActions}
          clearTrackerState={clearTrackerState}
          onRetriggerTrackers={onRetriggerTrackers}
          showRetryFailedAction={showRetryFailedAction}
          displayedFailures={displayedFailures}
          failedAgentCount={failedAgentTypes.length}
          onRetryFailedAgents={onRetryFailedAgents}
          onRetryAgent={onRetryAgent}
          onClose={onClose}
        />
      )}
    </div>
  );
}
