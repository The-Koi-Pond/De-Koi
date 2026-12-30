import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { CHAT_SCROLL_TO_BOTTOM_EVENT, type ChatScrollToBottomDetail } from "../../../../shared/lib/chat-scroll-events";
import { useChatStore } from "../../../../shared/stores/chat.store";
import {
  preserveTranscriptScrollAfterPrepend,
  readTranscriptScrollMetrics,
  resolveTranscriptScrollState,
  scheduleTranscriptBottomLock,
  scheduleTranscriptScrollWrite,
  scrollTranscriptToBottom,
  shouldFollowTranscriptBottom,
  type MessageWithSwipes,
} from "../../shared/chat-ui/index";

const FORCED_BOTTOM_WINDOW_MS = 5_000;

interface UseRoleplayTranscriptScrollOptions {
  activeChatId: string;
  messages: MessageWithSwipes[] | undefined;
  pageCount: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  isStreaming: boolean;
  totalMessageCount: number;
  messageOffset: number;
  messageIdByOrderIndex: Map<number, string>;
}

function escapeAttributeSelectorValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

export function useRoleplayTranscriptScroll({
  activeChatId,
  messages,
  pageCount,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  isStreaming,
  totalMessageCount,
  messageOffset,
  messageIdByOrderIndex,
}: UseRoleplayTranscriptScrollOptions) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const streamBuffer = useChatStore((state) => state.streamBuffers.get(activeChatId) ?? state.streamBuffer);
  const thinkingBuffer = useChatStore((state) => state.thinkingBuffers.get(activeChatId) ?? state.thinkingBuffer);
  const gotoRequest = useChatStore((state) => state.gotoRequest);
  const clearGotoRequest = useChatStore((state) => state.clearGotoRequest);

  const prevScrollHeightRef = useRef(0);
  const isLoadingMoreRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const userScrolledAwayRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const userScrolledAtRef = useRef(0);
  const forcedBottomScrollRef = useRef<{ requestedAt: number; behavior: ScrollBehavior } | null>(null);
  const openedAtBottomChatIdRef = useRef<string | null>(null);
  const followedTailMessageIdRef = useRef<string | null>(null);

  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;

  const scrollToMessagesBottom = useCallback((behavior: ScrollBehavior = "auto"): boolean => {
    const element = scrollRef.current;
    if (!element) return false;
    if (behavior === "smooth") {
      element.scrollTo({ top: element.scrollHeight, behavior });
      lastScrollTopRef.current = element.scrollTop;
    } else {
      lastScrollTopRef.current = scrollTranscriptToBottom(element);
    }
    return true;
  }, []);

  useEffect(() => {
    if (!isStreaming) {
      userScrolledAwayRef.current = false;
    }
  }, [isStreaming]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const handleScroll = () => {
      const metrics = readTranscriptScrollMetrics(element);
      const next = resolveTranscriptScrollState({
        metrics,
        lastScrollTop: lastScrollTopRef.current,
        wasUserScrolledAway: userScrolledAwayRef.current,
        userScrolledAt: userScrolledAtRef.current,
        isStreaming: isStreamingRef.current,
      });
      isNearBottomRef.current = next.isNearBottom;
      userScrolledAwayRef.current = next.userScrolledAway;
      userScrolledAtRef.current = next.userScrolledAt;
      lastScrollTopRef.current = next.lastScrollTop;
    };

    const handleUserGesture = () => {
      if (!isStreamingRef.current) return;
      userScrolledAwayRef.current = true;
      userScrolledAtRef.current = Date.now();
    };

    element.addEventListener("scroll", handleScroll, { passive: true });
    element.addEventListener("wheel", handleUserGesture, { passive: true });
    element.addEventListener("touchmove", handleUserGesture, { passive: true });

    return () => {
      element.removeEventListener("scroll", handleScroll);
      element.removeEventListener("wheel", handleUserGesture);
      element.removeEventListener("touchmove", handleUserGesture);
    };
  }, [activeChatId]);

  useEffect(() => {
    let cancelLock: (() => void) | null = null;

    const handleScrollToBottom = (event: Event) => {
      const detail = (event as CustomEvent<ChatScrollToBottomDetail | undefined>).detail;
      if (!detail || detail.chatId !== activeChatId) return;

      const behavior: ScrollBehavior = detail.behavior ?? "auto";
      forcedBottomScrollRef.current = { requestedAt: Date.now(), behavior };
      userScrolledAwayRef.current = false;
      isNearBottomRef.current = true;

      cancelLock?.();
      cancelLock = scheduleTranscriptBottomLock(() => scrollToMessagesBottom(behavior));
    };

    window.addEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, handleScrollToBottom);
    return () => {
      cancelLock?.();
      window.removeEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, handleScrollToBottom);
    };
  }, [activeChatId, scrollToMessagesBottom]);

  const newestMessage = messages && messages.length > 0 ? messages[messages.length - 1] : undefined;
  const newestMsgId = newestMessage?.id ?? null;
  const newestMsgRole = newestMessage?.role ?? null;

  useLayoutEffect(() => {
    if (
      openedAtBottomChatIdRef.current !== activeChatId &&
      messages?.length &&
      !isLoadingMoreRef.current &&
      scrollRef.current
    ) {
      return scheduleTranscriptScrollWrite(() => {
        if (!scrollRef.current) return;
        scrollToMessagesBottom("auto");
        isNearBottomRef.current = true;
        userScrolledAwayRef.current = false;
        openedAtBottomChatIdRef.current = activeChatId;
        followedTailMessageIdRef.current = newestMsgId;
      });
    }
  }, [activeChatId, messages?.length, newestMsgId, scrollToMessagesBottom]);

  useLayoutEffect(() => {
    if (isLoadingMoreRef.current) return;

    const forcedBottomScroll = forcedBottomScrollRef.current;
    const hasFreshForcedBottomScroll =
      forcedBottomScroll !== null && Date.now() - forcedBottomScroll.requestedAt < FORCED_BOTTOM_WINDOW_MS;
    if (forcedBottomScroll && !hasFreshForcedBottomScroll) {
      forcedBottomScrollRef.current = null;
    }

    const tailMessageChanged = Boolean(newestMsgId && followedTailMessageIdRef.current !== newestMsgId);
    const shouldFollowBottom = shouldFollowTranscriptBottom({
      hasFreshForcedBottomScroll,
      isNearBottom: isNearBottomRef.current,
      isOptimisticTail: Boolean(newestMsgId?.startsWith("__optimistic_")),
      isStreamingWithUserTail: isStreaming && newestMsgRole === "user",
      tailMessageChanged,
      userScrolledAway: userScrolledAwayRef.current,
    });

    followedTailMessageIdRef.current = newestMsgId;

    if (!shouldFollowBottom) return;

    const behavior: ScrollBehavior =
      hasFreshForcedBottomScroll && forcedBottomScroll ? forcedBottomScroll.behavior : "auto";
    forcedBottomScrollRef.current = null;
    scrollToMessagesBottom(behavior);
    isNearBottomRef.current = true;
    userScrolledAwayRef.current = false;

    const frame = window.requestAnimationFrame(() => {
      if (isLoadingMoreRef.current || userScrolledAwayRef.current) return;
      scrollToMessagesBottom(behavior);
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [activeChatId, isStreaming, newestMsgId, newestMsgRole, scrollToMessagesBottom, streamBuffer, thinkingBuffer]);

  useLayoutEffect(() => {
    if (!isLoadingMoreRef.current || !scrollRef.current || isFetchingNextPage) return;

    const element = scrollRef.current;
    const prevScrollHeight = prevScrollHeightRef.current;
    isLoadingMoreRef.current = false;

    return scheduleTranscriptScrollWrite(() => {
      preserveTranscriptScrollAfterPrepend(element, prevScrollHeight);
      lastScrollTopRef.current = element.scrollTop;
    });
  }, [isFetchingNextPage, messages?.length, pageCount]);

  const handleLoadMore = useCallback(() => {
    if (!scrollRef.current || !hasNextPage || isFetchingNextPage) return;
    prevScrollHeightRef.current = readTranscriptScrollMetrics(scrollRef.current).scrollHeight;
    isLoadingMoreRef.current = true;
    fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  useEffect(() => {
    if (!gotoRequest || gotoRequest.chatId !== activeChatId || messages === undefined) return;

    const targetNumber = gotoRequest.messageNumber;
    if (totalMessageCount > 0 && targetNumber > totalMessageCount) {
      toast.error(
        `Message #${targetNumber} doesn't exist. This chat has ${totalMessageCount} messages, so pick a number from 1 to ${totalMessageCount}.`,
      );
      clearGotoRequest();
      return;
    }

    const targetIndex = targetNumber - 1;
    if (targetIndex >= messageOffset) {
      const targetId = messageIdByOrderIndex.get(targetIndex);
      if (!targetId) {
        clearGotoRequest();
        return;
      }

      const frame = window.requestAnimationFrame(() => {
        const escapedId = escapeAttributeSelectorValue(targetId);
        const targetElement = document.querySelector<HTMLElement>(`[data-message-id="${escapedId}"]`);
        targetElement?.scrollIntoView({ behavior: "smooth", block: "center" });
        userScrolledAwayRef.current = true;
        clearGotoRequest();
      });
      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    if (hasNextPage && !isFetchingNextPage) {
      if (scrollRef.current) {
        prevScrollHeightRef.current = readTranscriptScrollMetrics(scrollRef.current).scrollHeight;
      }
      isLoadingMoreRef.current = true;
      fetchNextPage();
      return;
    }

    if (!hasNextPage) {
      clearGotoRequest();
    }
  }, [
    activeChatId,
    clearGotoRequest,
    fetchNextPage,
    gotoRequest,
    hasNextPage,
    isFetchingNextPage,
    messageIdByOrderIndex,
    messageOffset,
    messages,
    totalMessageCount,
  ]);

  return {
    scrollRef,
    messagesEndRef,
    handleLoadMore,
  };
}
