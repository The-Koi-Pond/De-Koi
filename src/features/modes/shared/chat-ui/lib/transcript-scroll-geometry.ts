const DEFAULT_NEAR_BOTTOM_THRESHOLD_PX = 150;
const DEFAULT_UPWARD_SCROLL_THRESHOLD_PX = 10;
const DEFAULT_REENGAGE_DELAY_MS = 300;
const DEFAULT_BOTTOM_LOCK_FRAME_COUNT = 2;

export type TranscriptScrollMetrics = {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
};

export function readTranscriptScrollMetrics(
  element: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">,
): TranscriptScrollMetrics {
  return {
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
    clientHeight: element.clientHeight,
  };
}

export type TranscriptScrollStateInput = {
  metrics: TranscriptScrollMetrics;
  lastScrollTop: number;
  wasUserScrolledAway: boolean;
  userScrolledAt: number;
  isStreaming: boolean;
  now?: number;
  nearBottomThresholdPx?: number;
  upwardScrollThresholdPx?: number;
  reengageDelayMs?: number;
};

export type TranscriptScrollState = {
  isNearBottom: boolean;
  userScrolledAway: boolean;
  userScrolledAt: number;
  lastScrollTop: number;
};

export function resolveTranscriptScrollState({
  metrics,
  lastScrollTop,
  wasUserScrolledAway,
  userScrolledAt,
  isStreaming,
  now = Date.now(),
  nearBottomThresholdPx = DEFAULT_NEAR_BOTTOM_THRESHOLD_PX,
  upwardScrollThresholdPx = DEFAULT_UPWARD_SCROLL_THRESHOLD_PX,
  reengageDelayMs = DEFAULT_REENGAGE_DELAY_MS,
}: TranscriptScrollStateInput): TranscriptScrollState {
  const distanceFromBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  const isNearBottom = distanceFromBottom <= nearBottomThresholdPx;
  const scrolledUp = lastScrollTop - metrics.scrollTop > upwardScrollThresholdPx;
  const scrolledDown = metrics.scrollTop > lastScrollTop;

  let userScrolledAway = wasUserScrolledAway;
  let nextUserScrolledAt = userScrolledAt;

  if (scrolledUp) {
    userScrolledAway = true;
    nextUserScrolledAt = now;
  } else if (wasUserScrolledAway) {
    if (isNearBottom && scrolledDown && now - userScrolledAt >= reengageDelayMs) {
      userScrolledAway = false;
    }
  } else if (!isNearBottom && !isStreaming) {
    userScrolledAway = true;
    nextUserScrolledAt = now;
  }

  return {
    isNearBottom,
    userScrolledAway,
    userScrolledAt: nextUserScrolledAt,
    lastScrollTop: metrics.scrollTop,
  };
}

export type TranscriptFollowBottomInput = {
  hasFreshForcedBottomScroll: boolean;
  isNearBottom: boolean;
  isOptimisticTail: boolean;
  isStreamingWithUserTail: boolean;
  tailMessageChanged?: boolean;
  userScrolledAway: boolean;
};

export function shouldFollowTranscriptBottom({
  hasFreshForcedBottomScroll,
  isNearBottom,
  isOptimisticTail,
  isStreamingWithUserTail,
  tailMessageChanged = false,
  userScrolledAway,
}: TranscriptFollowBottomInput): boolean {
  if (hasFreshForcedBottomScroll || isOptimisticTail || tailMessageChanged) {
    return true;
  }
  if (userScrolledAway) {
    return false;
  }
  return isNearBottom || isStreamingWithUserTail;
}

export type TranscriptWindowRevealInput = {
  hasOlderWindow: boolean;
  isLoadingMore: boolean;
  tailMessageChanged: boolean;
  streamingStarted: boolean;
  isOptimisticTail: boolean;
  hasFreshForcedBottomScroll: boolean;
  userScrolledAway: boolean;
};

export function shouldRevealLatestTranscriptWindow({
  hasOlderWindow,
  isLoadingMore,
  tailMessageChanged,
  streamingStarted,
  isOptimisticTail,
  hasFreshForcedBottomScroll,
  userScrolledAway,
}: TranscriptWindowRevealInput): boolean {
  if (!hasOlderWindow || isLoadingMore) {
    return false;
  }
  if (hasFreshForcedBottomScroll || isOptimisticTail || tailMessageChanged) {
    return true;
  }
  return streamingStarted && !userScrolledAway;
}

export function scheduleTranscriptScrollWrite(write: () => void): () => void {
  let cancelled = false;
  const frameId = window.requestAnimationFrame(() => {
    if (cancelled) return;
    write();
  });
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(frameId);
  };
}

export function scheduleTranscriptBottomLock(
  writeBottom: () => boolean | void,
  frameCount = DEFAULT_BOTTOM_LOCK_FRAME_COUNT,
): () => void {
  let cancelled = false;
  const frameIds: number[] = [];

  if (writeBottom() === false) {
    return () => {
      cancelled = true;
    };
  }

  const remainingFrames = Math.max(0, Math.floor(frameCount));
  const queueNext = (remaining: number) => {
    if (cancelled || remaining <= 0) return;
    const frameId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      if (writeBottom() === false) return;
      queueNext(remaining - 1);
    });
    frameIds.push(frameId);
  };

  queueNext(remainingFrames);

  return () => {
    cancelled = true;
    for (const frameId of frameIds) {
      window.cancelAnimationFrame(frameId);
    }
  };
}

export function scrollTranscriptToBottom(element: Pick<HTMLElement, "scrollHeight" | "scrollTop">): number {
  element.scrollTop = element.scrollHeight;
  return element.scrollTop;
}

export function transcriptScrollTopAfterBottomInsetGrowth(
  metrics: TranscriptScrollMetrics,
  growthPx: number,
  nearBottomThresholdPx = DEFAULT_NEAR_BOTTOM_THRESHOLD_PX,
): number | null {
  if (!Number.isFinite(growthPx) || growthPx <= 0) {
    return null;
  }
  const previousScrollHeight = metrics.scrollHeight - growthPx;
  const previousDistanceFromBottom = previousScrollHeight - metrics.scrollTop - metrics.clientHeight;
  if (previousDistanceFromBottom > nearBottomThresholdPx) {
    return null;
  }
  return metrics.scrollTop + growthPx;
}

export function preserveTranscriptScrollAfterPrepend(
  element: Pick<HTMLElement, "scrollHeight" | "scrollTop">,
  previousScrollHeight: number,
): number {
  const delta = element.scrollHeight - previousScrollHeight;
  if (delta > 0) {
    element.scrollTop += delta;
  }
  return element.scrollTop;
}
