import { lazy, Suspense, useEffect, useMemo, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { ApiError } from "../../../../shared/api/api-errors";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useChat, useChatSummaries } from "../../../catalog/chats/index";
import { MODE_ROUTE_LOADERS } from "../mode-route-loaders";
import { ModeHomeSurface } from "./ModeHomeSurface";

const ConversationModeRoute = lazy(MODE_ROUTE_LOADERS.conversation);
const RoleplayModeRoute = lazy(MODE_ROUTE_LOADERS.roleplay);
const FanficModeRoute = lazy(MODE_ROUTE_LOADERS.fanfic);
const TranceModeRoute = lazy(MODE_ROUTE_LOADERS.trance);

function RestoringChatState({
  error,
  onRetry,
  onGoHome,
}: {
  error?: unknown;
  onRetry?: () => void;
  onGoHome?: () => void;
}) {
  if (error) {
    return (
      <div
        data-component="ModeSurface.RestoringChat"
        className="flex h-full flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <p className="max-w-sm text-sm font-medium text-[var(--foreground)]">
          {toUserMessage(error, { fallback: "Could not reopen this chat right now." })}
        </p>
        <div className="flex items-center gap-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              Try again
            </button>
          )}
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              Back to Home
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-component="ModeSurface.RestoringChat"
      className="flex h-full flex-1 flex-col items-center justify-center p-6"
    >
      <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-medium text-[var(--muted-foreground)] shadow-sm">
        <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
        <span>Opening chat...</span>
      </div>
    </div>
  );
}

interface ModeSurfaceProps {
  onOpenDiscover?: () => void;
  readinessSurface?: ReactNode;
}

export function ModeSurface({ onOpenDiscover, readinessSurface = null }: ModeSurfaceProps) {
  const activeChatId = useChatStore((state) => state.activeChatId);
  const setActiveChatId = useChatStore((state) => state.setActiveChatId);

  const { data: chat, isLoading, isFetching, error, refetch } = useChat(activeChatId);
  const { data: chatSummaries, isLoading: summariesLoading, isFetching: summariesFetching } = useChatSummaries();

  const activeChatSummary = useMemo(
    () => (activeChatId ? (chatSummaries?.find((summary) => summary.id === activeChatId) ?? null) : null),
    [activeChatId, chatSummaries],
  );

  useEffect(() => {
    if (!activeChatId) return;
    if (error instanceof ApiError && error.status === 404) {
      setActiveChatId(null);
      return;
    }
    if (
      !error &&
      !chat &&
      !isLoading &&
      !isFetching &&
      Array.isArray(chatSummaries) &&
      !summariesLoading &&
      !summariesFetching &&
      !activeChatSummary
    ) {
      setActiveChatId(null);
    }
  }, [
    activeChatId,
    activeChatSummary,
    chat,
    chatSummaries,
    error,
    isFetching,
    isLoading,
    setActiveChatId,
    summariesFetching,
    summariesLoading,
  ]);

  if (!activeChatId) {
    return (
      <ModeHomeSurface
        onOpenDiscover={onOpenDiscover}
        hasActivity={(chatSummaries?.length ?? 0) > 0}
        readinessSurface={readinessSurface}
      />
    );
  }

  const isNotFound = error instanceof ApiError && error.status === 404;
  if (isNotFound) {
    return <RestoringChatState />;
  }

  const resolvedMode = chat?.mode ?? activeChatSummary?.mode ?? null;
  if (!resolvedMode) {
    return <RestoringChatState error={error} onRetry={() => void refetch()} onGoHome={() => setActiveChatId(null)} />;
  }

  return (
    <Suspense fallback={<RestoringChatState />}>
      {resolvedMode === "conversation" ? (
        <ConversationModeRoute activeChatId={activeChatId} />
      ) : resolvedMode === "fanfic" ? (
        <FanficModeRoute key={activeChatId} activeChatId={activeChatId} />
      ) : resolvedMode === "trance" ? (
        <TranceModeRoute key={activeChatId} activeChatId={activeChatId} />
      ) : (
        <RoleplayModeRoute activeChatId={activeChatId} fallbackChatMode="roleplay" />
      )}
    </Suspense>
  );
}
