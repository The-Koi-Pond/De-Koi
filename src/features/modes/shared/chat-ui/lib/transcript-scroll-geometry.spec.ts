// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import {
  resolveTranscriptScrollState,
  scheduleTranscriptBottomLock,
  shouldFollowTranscriptBottom,
  shouldRevealLatestTranscriptWindow,
  transcriptScrollTopAfterBottomInsetGrowth,
} from "./transcript-scroll-geometry";

describe("transcriptScrollTopAfterBottomInsetGrowth", () => {
  // The bottom padding just grew by 120px (a card opened above the message box), so scrollHeight already includes it.
  it("keeps a reader who was at the bottom at the bottom", () => {
    expect(
      transcriptScrollTopAfterBottomInsetGrowth({ scrollHeight: 2120, scrollTop: 1000, clientHeight: 1000 }, 120),
    ).toBe(1120);
  });

  it("leaves a reader who had scrolled up where they are", () => {
    expect(
      transcriptScrollTopAfterBottomInsetGrowth({ scrollHeight: 2120, scrollTop: 400, clientHeight: 1000 }, 120),
    ).toBeNull();
  });

  it("does nothing when the inset shrank or stayed the same", () => {
    const metrics = { scrollHeight: 2000, scrollTop: 1000, clientHeight: 1000 };
    expect(transcriptScrollTopAfterBottomInsetGrowth(metrics, 0)).toBeNull();
    expect(transcriptScrollTopAfterBottomInsetGrowth(metrics, -80)).toBeNull();
  });
});

describe("transcript scroll geometry", () => {
  it("keeps locking to the latest bottom while transcript height settles", () => {
    const frames: FrameRequestCallback[] = [];
    let nextFrameId = 1;
    const requestFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return nextFrameId++;
    });
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const transcript = { scrollHeight: 120, scrollTop: 0 };
    const writeBottom = vi.fn(() => {
      transcript.scrollTop = transcript.scrollHeight;
    });

    const cancel = scheduleTranscriptBottomLock(writeBottom);

    expect(writeBottom).toHaveBeenCalledTimes(1);
    expect(transcript.scrollTop).toBe(120);

    transcript.scrollHeight = 260;
    frames.shift()?.(16);

    expect(writeBottom).toHaveBeenCalledTimes(2);
    expect(transcript.scrollTop).toBe(260);

    transcript.scrollHeight = 420;
    frames.shift()?.(32);

    expect(writeBottom).toHaveBeenCalledTimes(3);
    expect(transcript.scrollTop).toBe(420);

    cancel();

    expect(requestFrame).toHaveBeenCalledTimes(2);
    expect(cancelFrame).toHaveBeenCalledWith(1);
    expect(cancelFrame).toHaveBeenCalledWith(2);
  });

  it("stops queued bottom locks when the write declines continuation", () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    let shouldContinue = true;
    const writeBottom = vi.fn(() => shouldContinue);

    scheduleTranscriptBottomLock(writeBottom);

    expect(writeBottom).toHaveBeenCalledTimes(1);

    shouldContinue = false;
    frames.shift()?.(16);
    frames.shift()?.(32);

    expect(writeBottom).toHaveBeenCalledTimes(2);
  });
  it("lets an explicit or optimistic new turn replace an idle scroll-away latch", () => {
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: true,
        isNearBottom: false,
        isOptimisticTail: false,
        isStreamingWithUserTail: false,
        userScrolledAway: true,
      }),
    ).toBe(true);
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: false,
        isNearBottom: false,
        isOptimisticTail: true,
        isStreamingWithUserTail: false,
        userScrolledAway: true,
      }),
    ).toBe(true);
  });

  it("follows a newly appended assistant tail even after the user scrolled away", () => {
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: false,
        isNearBottom: false,
        isOptimisticTail: false,
        isStreamingWithUserTail: false,
        tailMessageChanged: true,
        userScrolledAway: false,
      }),
    ).toBe(true);
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: false,
        isNearBottom: false,
        isOptimisticTail: false,
        isStreamingWithUserTail: false,
        tailMessageChanged: true,
        userScrolledAway: true,
      }),
    ).toBe(true);
  });
});

describe("transcript scroll state", () => {
  it("tracks upward scroll-away before streaming begins", () => {
    const state = resolveTranscriptScrollState({
      metrics: { scrollHeight: 2000, scrollTop: 600.5, clientHeight: 700 },
      lastScrollTop: 640.75,
      wasUserScrolledAway: false,
      userScrolledAt: 0,
      isStreaming: false,
      now: 1000,
    });

    expect(state.userScrolledAway).toBe(true);
    expect(state.userScrolledAt).toBe(1000);
    expect(state.lastScrollTop).toBe(600.5);
  });

  it("keeps streaming upward scrolls disengaged even when still near bottom", () => {
    const state = resolveTranscriptScrollState({
      metrics: { scrollHeight: 1000, scrollTop: 860, clientHeight: 100 },
      lastScrollTop: 900,
      wasUserScrolledAway: false,
      userScrolledAt: 0,
      isStreaming: true,
      now: 1000,
    });

    expect(state.isNearBottom).toBe(true);
    expect(state.userScrolledAway).toBe(true);
    expect(state.userScrolledAt).toBe(1000);
    expect(state.lastScrollTop).toBe(860);
  });

  it("keeps auto-scroll disengaged on stale near-bottom noise", () => {
    const state = resolveTranscriptScrollState({
      metrics: { scrollHeight: 1000, scrollTop: 920, clientHeight: 100 },
      lastScrollTop: 920,
      wasUserScrolledAway: true,
      userScrolledAt: 500,
      isStreaming: true,
      now: 900,
    });

    expect(state.isNearBottom).toBe(true);
    expect(state.userScrolledAway).toBe(true);
    expect(state.userScrolledAt).toBe(500);
    expect(state.lastScrollTop).toBe(920);
  });

  it("re-engages auto-scroll after a confirmed return toward the bottom", () => {
    const state = resolveTranscriptScrollState({
      metrics: { scrollHeight: 1000, scrollTop: 920, clientHeight: 100 },
      lastScrollTop: 860,
      wasUserScrolledAway: true,
      userScrolledAt: 500,
      isStreaming: true,
      now: 900,
    });

    expect(state.isNearBottom).toBe(true);
    expect(state.userScrolledAway).toBe(false);
    expect(state.userScrolledAt).toBe(500);
    expect(state.lastScrollTop).toBe(920);
  });
  it("does not force a streaming user-tail transcript after the user scrolls away", () => {
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: false,
        isNearBottom: true,
        isOptimisticTail: false,
        isStreamingWithUserTail: true,
        userScrolledAway: true,
      }),
    ).toBe(false);
  });

  it("still honors explicit and optimistic bottom jumps", () => {
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: false,
        isNearBottom: false,
        isOptimisticTail: true,
        isStreamingWithUserTail: false,
        userScrolledAway: false,
      }),
    ).toBe(true);
    expect(
      shouldFollowTranscriptBottom({
        hasFreshForcedBottomScroll: true,
        isNearBottom: false,
        isOptimisticTail: false,
        isStreamingWithUserTail: false,
        userScrolledAway: false,
      }),
    ).toBe(true);
  });
  it("reveals the newest transcript window for every new tail message", () => {
    expect(
      shouldRevealLatestTranscriptWindow({
        hasOlderWindow: true,
        isLoadingMore: false,
        tailMessageChanged: true,
        streamingStarted: false,
        isOptimisticTail: true,
        hasFreshForcedBottomScroll: true,
        userScrolledAway: true,
      }),
    ).toBe(true);
    expect(
      shouldRevealLatestTranscriptWindow({
        hasOlderWindow: true,
        isLoadingMore: false,
        tailMessageChanged: true,
        streamingStarted: true,
        isOptimisticTail: false,
        hasFreshForcedBottomScroll: false,
        userScrolledAway: true,
      }),
    ).toBe(true);
  });
});
