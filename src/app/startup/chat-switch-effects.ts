import { useEffect } from "react";

import { useTrackerStateStore } from "../../features/runtime/world-state/store";
import { useAgentStore } from "../../shared/stores/agent.store";
import { useChatStore } from "../../shared/stores/chat.store";
import { useRoleplayEncounterStore } from "../../shared/stores/roleplay-encounter.store";

export function useChatSwitchEffects() {
  useEffect(() => {
    let previousChatId = useChatStore.getState().activeChatId;

    return useChatStore.subscribe((state) => {
      const activeChatId = state.activeChatId;
      if (activeChatId === previousChatId) return;
      previousChatId = activeChatId;

      useAgentStore.getState().reset();
      useTrackerStateStore.getState().setTrackerState(null);
      useRoleplayEncounterStore.getState().leaveChat(activeChatId);
    });
  }, []);
}
