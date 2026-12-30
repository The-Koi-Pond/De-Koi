import { useCallback, useEffect, useState } from "react";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useGenerate } from "../../../runtime/generation/index";

export type AgentInjectionReviewRequest = {
  chatId: string;
  injections: Array<{
    agentType: string;
    agentName: string;
    text: string;
  }>;
};

const AGENT_INJECTION_REVIEW_EVENT = "marinara:agent-injection-review";

export function useAgentInjectionReview() {
  const { generate } = useGenerate();
  const [request, setRequest] = useState<AgentInjectionReviewRequest | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const handleReviewEvent = (event: Event) => {
      const detail = (event as CustomEvent<AgentInjectionReviewRequest | undefined>).detail;
      if (!detail || typeof detail.chatId !== "string" || !detail.chatId || !Array.isArray(detail.injections)) {
        return;
      }
      if (detail.chatId !== useChatStore.getState().activeChatId) {
        return;
      }
      setRequest(detail);
      setDrafts(Object.fromEntries(detail.injections.map((injection) => [injection.agentType, injection.text])));
    };

    window.addEventListener(AGENT_INJECTION_REVIEW_EVENT, handleReviewEvent);
    return () => {
      window.removeEventListener(AGENT_INJECTION_REVIEW_EVENT, handleReviewEvent);
    };
  }, []);

  const onDraftChange = useCallback((agentType: string, text: string) => {
    setDrafts((prev) => ({ ...prev, [agentType]: text }));
  }, []);

  const onClose = useCallback(() => {
    setRequest(null);
    setDrafts({});
  }, []);

  const onContinue = useCallback(() => {
    if (!request) return;
    const overrides = request.injections.map((injection) => ({
      agentType: injection.agentType,
      agentName: injection.agentName,
      text: drafts[injection.agentType] ?? injection.text,
    }));
    const chatId = request.chatId;
    setRequest(null);
    setDrafts({});
    void generate({
      chatId,
      connectionId: null,
      agentInjectionOverrides: overrides,
    });
  }, [drafts, generate, request]);

  return {
    request,
    drafts,
    onDraftChange,
    onContinue,
    onClose,
  };
}
