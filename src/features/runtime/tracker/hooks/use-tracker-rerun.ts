import { useCallback } from "react";
import { toast } from "sonner";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useGenerate } from "../../generation/index";
import { TRACKER_AGENT_TYPE_IDS } from "../../world-state/index";

export interface UseTrackerRerunOptions {
  activeChatId: string | null;
  enabledAgentTypes: ReadonlySet<string>;
  flushPatch?: () => Promise<void>;
  gameStateRefreshing: boolean;
}

export function useTrackerRerun({
  activeChatId,
  enabledAgentTypes,
  flushPatch,
  gameStateRefreshing,
}: UseTrackerRerunOptions) {
  const { retryAgents } = useGenerate();
  const isAgentProcessing = useAgentStore((s) => s.isProcessing);
  const isStreamingGlobal = useChatStore((s) => s.isStreaming);
  const streamingChatId = useChatStore((s) => s.streamingChatId);

  const trackerRetryBusy =
    isAgentProcessing || (isStreamingGlobal && streamingChatId === activeChatId) || gameStateRefreshing;

  const rerunTracker = useCallback(
    async (agentType: string) => {
      if (
        !activeChatId ||
        trackerRetryBusy ||
        !TRACKER_AGENT_TYPE_IDS.has(agentType) ||
        !enabledAgentTypes.has(agentType)
      ) {
        return;
      }

      try {
        await flushPatch?.();
        await retryAgents(activeChatId, [agentType]);
      } catch (error) {
        console.warn("[TrackerDataSidebar] Failed to rerun tracker:", error);
        toast.error(toUserMessage(error, "trackerRerun"));
      }
    },
    [activeChatId, enabledAgentTypes, flushPatch, retryAgents, trackerRetryBusy],
  );

  return {
    rerunTracker,
    trackerRetryBusy,
  };
}
