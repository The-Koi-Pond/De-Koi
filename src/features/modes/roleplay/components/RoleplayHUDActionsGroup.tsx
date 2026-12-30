import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Loader2, Sparkles } from "lucide-react";
import type { Message } from "../../../../engine/contracts/types/chat";
import type { AgentFailure } from "../../../../shared/lib/agent-failures";
import { cn } from "../../../../shared/lib/utils";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useCustomAgentRuns, type AgentConfigRow, type AgentRunRow } from "../../../catalog/agents/index";
import { DeferredHUDPanelFallback, WIDGET } from "./RoleplayHUDWidgetShell";

const RoleplayHUDActionsMenu = lazy(() =>
  import("./roleplay-hud-actions-menu").then((module) => ({ default: module.RoleplayHUDActionsMenu })),
);

const DROPDOWN_WIDTH_PX = 288;
const DROPDOWN_MAX_HEIGHT_PX = 320;
const VIEWPORT_MARGIN_PX = 8;
const ANCHOR_GAP_PX = 4;
const EMPTY_RUNS: AgentRunRow[] = [];

interface ThoughtBubbleItem {
  agentId: string;
  agentName: string;
  content: string;
  timestamp: number;
}

interface ActionsGroupProps {
  chatId: string;
  injectionSourceMessages?: Message[];
  agentConfigs?: AgentConfigRow[];
  isVertical?: boolean;
  agentsOpen: boolean;
  setAgentsOpen: (open: boolean) => void;
  isAgentProcessing: boolean;
  isGenerationBusy?: boolean;
  thoughtBubbles: ThoughtBubbleItem[];
  clearThoughtBubbles: () => void;
  dismissThoughtBubble: (index: number) => void;
  enabledAgentTypes?: Set<string>;
  clearTrackerState: () => void;
  onRetriggerTrackers?: () => void;
  onRetryFailedAgents?: () => void;
  onRetryAgent?: (agentType: string) => void;
  failedAgentTypes?: string[];
  failedAgentFailures?: AgentFailure[];
  showInjectionsTab?: boolean;
}

function getRunIdentity(run: AgentRunRow & { agentId?: string | null }): string {
  return run.agentType?.trim() || run.agentId?.trim() || run.id?.trim() || "custom-agent";
}

export function ActionsGroup({
  chatId,
  injectionSourceMessages,
  agentConfigs,
  isVertical = false,
  agentsOpen,
  setAgentsOpen,
  isAgentProcessing,
  isGenerationBusy = isAgentProcessing,
  thoughtBubbles,
  clearThoughtBubbles,
  dismissThoughtBubble,
  enabledAgentTypes,
  clearTrackerState,
  onRetriggerTrackers,
  onRetryFailedAgents,
  onRetryAgent,
  failedAgentTypes = [],
  failedAgentFailures = [],
  showInjectionsTab = false,
}: ActionsGroupProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties>({
    position: "fixed",
    top: VIEWPORT_MARGIN_PX,
    left: VIEWPORT_MARGIN_PX,
  });

  const echoChamberOpen = useUIStore((state) => state.echoChamberOpen);
  const toggleEchoChamber = useUIStore((state) => state.toggleEchoChamber);
  const echoMessages = useAgentStore((state) => state.echoMessages);

  const { data: customAgentRunsData, isLoading: customAgentRunsLoading } = useCustomAgentRuns(chatId, agentsOpen);
  const customAgentRuns = customAgentRunsData ?? EMPTY_RUNS;

  const generatedAgentCount = useMemo(() => {
    const ids = new Set<string>();
    for (const bubble of thoughtBubbles) {
      ids.add(bubble.agentId);
    }
    for (const run of customAgentRuns) {
      ids.add(getRunIdentity(run));
    }
    if (echoMessages.length > 0) {
      ids.add("echo-chamber");
    }
    return ids.size;
  }, [customAgentRuns, echoMessages.length, thoughtBubbles]);

  const showEcho = Boolean(enabledAgentTypes?.has("echo-chamber")) || echoMessages.length > 0;
  const failedCount = failedAgentTypes.length;

  const buttonTitle = useMemo(() => {
    const details: string[] = [];
    if (isAgentProcessing) details.push("running");
    if (generatedAgentCount > 0) details.push(`${generatedAgentCount} active`);
    if (failedCount > 0) details.push(`${failedCount} failed`);
    return details.length > 0 ? `Agents & Actions (${details.join(", ")})` : "Agents & Actions";
  }, [failedCount, generatedAgentCount, isAgentProcessing]);

  const updatePosition = useCallback(() => {
    const anchor = buttonRef.current;
    if (!anchor || typeof window === "undefined") return;

    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(DROPDOWN_WIDTH_PX, Math.max(160, viewportWidth - VIEWPORT_MARGIN_PX * 2));

    const openAbove = rect.bottom + ANCHOR_GAP_PX + DROPDOWN_MAX_HEIGHT_PX > viewportHeight;
    const preferredLeft = isVertical ? rect.right + ANCHOR_GAP_PX : rect.left;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - width - VIEWPORT_MARGIN_PX);
    const left = Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(preferredLeft, maxLeft)));

    if (openAbove) {
      const bottom = Math.round(
        Math.max(
          VIEWPORT_MARGIN_PX,
          Math.min(viewportHeight - rect.top + ANCHOR_GAP_PX, viewportHeight - VIEWPORT_MARGIN_PX),
        ),
      );
      setDropdownStyle({ position: "fixed", left, bottom });
    } else {
      const top = Math.round(
        Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.bottom + ANCHOR_GAP_PX, viewportHeight - VIEWPORT_MARGIN_PX)),
      );
      setDropdownStyle({ position: "fixed", left, top });
    }
  }, [isVertical]);

  useLayoutEffect(() => {
    if (!agentsOpen) return;
    updatePosition();

    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updatePosition();
      });
    };

    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, { capture: true, passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, { capture: true });
    };
  }, [agentsOpen, updatePosition]);

  useEffect(() => {
    if (!agentsOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target) || dropdownRef.current?.contains(target)) {
        return;
      }
      setAgentsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAgentsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [agentsOpen, setAgentsOpen]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setAgentsOpen(!agentsOpen)}
        title={buttonTitle}
        aria-label={buttonTitle}
        aria-expanded={agentsOpen}
        className={cn(
          WIDGET,
          "relative",
          agentsOpen && "border-[var(--primary)]/50 bg-[var(--primary)]/15",
          isAgentProcessing && "text-[var(--primary)]",
        )}
      >
        {isAgentProcessing ? (
          <Loader2 size="0.9375rem" className="shrink-0 animate-spin text-[var(--primary)]" aria-hidden="true" />
        ) : (
          <Sparkles size="0.9375rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
        )}

        {generatedAgentCount > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-1 -top-1 hidden min-w-[0.9375rem] items-center justify-center rounded-full bg-[var(--primary)] px-1 text-[0.5625rem] font-bold leading-tight text-[var(--primary-foreground)] shadow-sm md:inline-flex"
          >
            {generatedAgentCount}
          </span>
        )}

        {failedCount > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-1 -right-1 inline-flex min-w-[0.9375rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[0.5625rem] font-bold leading-tight text-black shadow-sm"
          >
            {failedCount}
          </span>
        )}
      </button>

      {agentsOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={dropdownRef}
            style={dropdownStyle}
            className="fixed z-[9999] max-h-80 w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--popover,var(--card))] shadow-2xl backdrop-blur-md"
          >
            <Suspense fallback={<DeferredHUDPanelFallback label="Loading agents…" />}>
              <RoleplayHUDActionsMenu
                chatId={chatId}
                injectionSourceMessages={injectionSourceMessages}
                isAgentProcessing={isAgentProcessing}
                isGenerationBusy={isGenerationBusy}
                thoughtBubbles={thoughtBubbles}
                clearThoughtBubbles={clearThoughtBubbles}
                dismissThoughtBubble={dismissThoughtBubble}
                customAgentRuns={customAgentRuns}
                customAgentRunsLoading={customAgentRunsLoading}
                agentConfigs={agentConfigs}
                enabledAgentTypes={enabledAgentTypes}
                showEcho={showEcho}
                echoChamberOpen={echoChamberOpen}
                toggleEchoChamber={toggleEchoChamber}
                echoMessageCount={echoMessages.length}
                clearTrackerState={clearTrackerState}
                onRetriggerTrackers={onRetriggerTrackers}
                onRetryFailedAgents={onRetryFailedAgents}
                onRetryAgent={onRetryAgent}
                failedAgentTypes={failedAgentTypes}
                failedAgentFailures={failedAgentFailures}
                onClose={() => setAgentsOpen(false)}
                showInjectionsTab={showInjectionsTab}
              />
            </Suspense>
          </div>,
          document.body,
        )}
    </>
  );
}
