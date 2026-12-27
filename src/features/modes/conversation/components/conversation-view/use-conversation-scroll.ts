import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Message } from "../../../../../engine/contracts/types/chat";
import {
  CHAT_SCROLL_TO_BOTTOM_EVENT,
  type ChatScrollToBottomDetail,
} from "../../../../../shared/lib/chat-scroll-events";
import {
  getTranscriptRenderWindow,
  preserveTranscriptScrollAfterPrepend,
  readTranscriptScrollMetrics,
  resolveTranscriptScrollState,
  scheduleTranscriptBottomLock,
  scheduleTranscriptScrollWrite,
  scrollTranscriptToBottom,
  shouldFollowTranscriptBottom,
  shouldRevealLatestTranscriptWindow,
  TRANSCRIPT_RENDER_WINDOW_STEP,
  useJumpToMessage,
} from "../../../shared/chat-ui/index";

const FORCED_BOTTOM_WINDOW_MS = 5_000;

interface UseConversationScrollOptions {
  chatId: string;
  messages: Message[] | undefined;
  isLoading: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  pageCount: number;
  isStreaming: boolean;
  streamBuffer: string;
  thinkingBuffer: string;
}

export function useConversationScroll({
  chatId,
  messages,
  isLoading,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  pageCount,
  isStreaming,
  streamBuffer,
  thinkingBuffer,
}: UseConversationScrollOptions) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [transcriptWindowStart, setTranscriptWindowStart] = useState<number | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const isNearBottomRef = useRef(true);
  const userScrolledAwayRef = useRef(false);
  const userScrolledAtRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const forcedBottomUntilRef = useRef(0);
  const hasOpenedBottomForChatRef = useRef<string | null>(null);
  const prevScrollHeightRef = useRef<number | null>(null);
  const isLoadingMoreRef = useRef(false);
  const prevPageCountRef = useRef(pageCount);
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;
  const prevTailIdRef = useRef<string | null>(null);
  const wasStreamingRef = useRef(false);
  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;

  const transcriptWindow = useMemo(
    () => getTranscriptRenderWindow(messages, { startIndex: transcriptWindowStart }),
    [messages, transcriptWindowStart],
  );

  useJumpToMessage({
    chatId,
    messages,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    setTranscriptWindowStart,
    scrollContainerRef,
  });

  // Reset per-chat scroll state when switching chats.
  useEffect(() => {
    setTranscriptWindowStart(null);
    setShowJumpToLatest(false);
    isNearBottomRef.current = true;
    userScrolledAwayRef.current = false;
    userScrolledAtRef.current = 0;
    lastScrollTopRef.current = 0;
    forcedBottomUntilRef.current = 0;
    hasOpenedBottomForChatRef.current = null;
    prevScrollHeightRef.current = null;
    isLoadingMoreRef.current = false;
    prevPageCountRef.current = pageCountRef.current;
    prevTailIdRef.current = null;
    wasStreamingRef.current = false;
  }, [chatId]);

  // Track user scrolling via scroll, wheel, and touchmove.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateScrollState = () => {
      const metrics = readTranscriptScrollMetrics(el);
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
      setShowJumpToLatest(next.userScrolledAway && !next.isNearBottom);
    };

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        userScrolledAwayRef.current = true;
        userScrolledAtRef.current = Date.now();
        if (el.scrollHeight - el.scrollTop - el.clientHeight > 80) {
          setShowJumpToLatest(true);
        }
      }
    };

    const handleTouchMove = () => {
      updateScrollState();
    };

    el.addEventListener("scroll", updateScrollState, { passive: true });
    el.addEventListener("wheel", handleWheel, { passive: true });
    el.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      el.removeEventListener("scroll", updateScrollState);
      el.removeEventListener("wheel", handleWheel);
      el.removeEventListener("touchmove", handleTouchMove);
    };
  }, [chatId]);

  // Listen for explicit scroll-to-bottom requests for this chat.
  useEffect(() => {
    const handleScrollToBottomEvent = (event: Event) => {
      const detail = (event as CustomEvent<ChatScrollToBottomDetail>).detail;
      if (!detail || detail.chatId !== chatId) return;

      forcedBottomUntilRef.current = Date.now() + FORCED_BOTTOM_WINDOW_MS;
      userScrolledAwayRef.current = false;
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
      setTranscriptWindowStart(null);

      scheduleTranscriptBottomLock(() => {
        const el = scrollContainerRef.current;
        if (!el) return false;
        lastScrollTopRef.current = scrollTranscriptToBottom(el);
        return true;
      });
    };

    window.addEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, handleScrollToBottomEvent);
    return () => {
      window.removeEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, handleScrollToBottomEvent);
    };
  }, [chatId]);

  // Open at bottom on initial load per chatId.
  useLayoutEffect(() => {
    if (isLoading || !messages || hasOpenedBottomForChatRef.current === chatId) return;
    hasOpenedBottomForChatRef.current = chatId;
    prevTailIdRef.current = messages[messages.length - 1]?.id ?? null;

    return scheduleTranscriptBottomLock(() => {
      const el = scrollContainerRef.current;
      if (!el) return false;
      lastScrollTopRef.current = scrollTranscriptToBottom(el);
      isNearBottomRef.current = true;
      userScrolledAwayRef.current = false;
      return true;
    });
  }, [chatId, isLoading, messages]);

  // Preserve scroll height when older pages are prepended.
  useLayoutEffect(() => {
    if (pageCount > prevPageCountRef.current && prevScrollHeightRef.current !== null) {
      const el = scrollContainerRef.current;
      const previousHeight = prevScrollHeightRef.current;
      prevScrollHeightRef.current = null;
      isLoadingMoreRef.current = false;
      setTranscriptWindowStart(0);

      if (el) {
        return scheduleTranscriptScrollWrite(() => {
          preserveTranscriptScrollAfterPrepend(el, previousHeight);
          lastScrollTopRef.current = el.scrollTop;
        });
      }
    }
    prevPageCountRef.current = pageCountRef.current;
  }, [pageCount, messages?.length]);

  // Follow bottom on new tail messages or streaming updates.
  useEffect(() => {
    if (!messages || hasOpenedBottomForChatRef.current !== chatId) return;

    const tail = messages[messages.length - 1];
    const tailId = tail?.id ?? null;
    const tailMessageChanged = tailId !== null && tailId !== prevTailIdRef.current;
    prevTailIdRef.current = tailId;

    const streamingStarted = isStreaming && !wasStreamingRef.current;
    wasStreamingRef.current = isStreaming;

    const hasFreshForcedBottomScroll = Date.now() < forcedBottomUntilRef.current;
    const isOptimisticTail = Boolean(tailId?.startsWith("optimistic-"));
    const isStreamingWithUserTail = isStreaming && tail?.role === "user";

    if (
      shouldRevealLatestTranscriptWindow({
        hasOlderWindow: transcriptWindow.hiddenAfterCount > 0,
        isLoadingMore: isLoadingMoreRef.current || isFetchingNextPage,
        tailMessageChanged,
        streamingStarted,
        isOptimisticTail,
        hasFreshForcedBottomScroll,
        userScrolledAway: userScrolledAwayRef.current,
      })
    ) {
      setTranscriptWindowStart(null);
    }

    if (
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll,
        isNearBottom: isNearBottomRef.current,
        isOptimisticTail,
        isStreamingWithUserTail,
        tailMessageChanged,
        userScrolledAway: userScrolledAwayRef.current,
      })
    ) {
      return scheduleTranscriptScrollWrite(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        lastScrollTopRef.current = scrollTranscriptToBottom(el);
        isNearBottomRef.current = true;
      });
    }
  }, [
    chatId,
    isFetchingNextPage,
    isStreaming,
    messages,
    streamBuffer,
    thinkingBuffer,
    transcriptWindow.hiddenAfterCount,
  ]);

  const handleLoadOlder = useCallback(() => {
    const el = scrollContainerRef.current;
    if (transcriptWindow.hiddenBeforeCount > 0) {
      const previousHeight = el?.scrollHeight ?? null;
      setTranscriptWindowStart(Math.max(0, transcriptWindow.startIndex - TRANSCRIPT_RENDER_WINDOW_STEP));
      if (el && previousHeight !== null) {
        scheduleTranscriptScrollWrite(() => {
          preserveTranscriptScrollAfterPrepend(el, previousHeight);
          lastScrollTopRef.current = el.scrollTop;
        });
      }
      return;
    }

    if (hasNextPage && !isFetchingNextPage) {
      prevScrollHeightRef.current = el?.scrollHeight ?? null;
      isLoadingMoreRef.current = true;
      fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, transcriptWindow.hiddenBeforeCount, transcriptWindow.startIndex]);

  const handleShowNewer = useCallback(() => {
    const nextStart = transcriptWindow.startIndex + TRANSCRIPT_RENDER_WINDOW_STEP;
    if (nextStart >= transcriptWindow.latestStartIndex) {
      setTranscriptWindowStart(null);
    } else {
      setTranscriptWindowStart(nextStart);
    }
  }, [transcriptWindow.latestStartIndex, transcriptWindow.startIndex]);

  const handleJumpToLatest = useCallback(() => {
    forcedBottomUntilRef.current = Date.now() + FORCED_BOTTOM_WINDOW_MS;
    userScrolledAwayRef.current = false;
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    setTranscriptWindowStart(null);

    scheduleTranscriptScrollWrite(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      lastScrollTopRef.current = scrollTranscriptToBottom(el);
    });
  }, []);

  const scrollToBottomIfFollowing = useCallback(() => {
    if (!isNearBottomRef.current || userScrolledAwayRef.current) return;
    scheduleTranscriptScrollWrite(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      lastScrollTopRef.current = scrollTranscriptToBottom(el);
    });
  }, []);

  return {
    scrollContainerRef,
    transcriptWindow,
    showJumpToLatest,
    handleJumpToLatest,
    handleLoadOlder,
    handleShowNewer,
    scrollToBottomIfFollowing,
  };
}
