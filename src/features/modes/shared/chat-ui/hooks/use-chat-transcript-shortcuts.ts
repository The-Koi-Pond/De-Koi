import { useCallback, useEffect, type RefObject } from "react";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import type { MessageWithSwipes, RegenerateOptions } from "../types";

const SWIPE_IGNORE_SELECTOR =
  'input, textarea, select, button, a, [contenteditable="true"], [role="button"], [data-radix-popper-content-wrapper], [data-no-intuitive-swipe]';
const ARROW_UP_BLOCK_SELECTOR = 'input, select, [contenteditable="true"]';

const TOUCH_SWIPE_MIN_DX_PX = 56;
const TOUCH_SWIPE_MAX_DY_PX = 44;
const TOUCH_SWIPE_HORIZONTAL_RATIO = 1.35;

interface UseChatTranscriptShortcutsOptions {
  activeChatId: string | null;
  blocked: boolean;
  isStreaming: boolean;
  agentProcessing: boolean;
  latestAssistantMessageForSwipes: MessageWithSwipes | null;
  latestMessageForEdit: MessageWithSwipes | null;
  touchSurfaceRef?: RefObject<HTMLElement | null>;
  onSetActiveSwipe: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
}

function shouldIgnoreSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(SWIPE_IGNORE_SELECTOR));
}

function hasActiveTextSelection(): boolean {
  const selection = typeof window !== "undefined" ? window.getSelection() : null;
  return Boolean(selection && selection.toString().trim().length > 0);
}

function isArrowUpEditTargetAllowed(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return true;
  if (target instanceof HTMLTextAreaElement) {
    return target.value.length === 0;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return false;
  }
  return !target.closest(ARROW_UP_BLOCK_SELECTOR);
}

export function useChatTranscriptShortcuts({
  activeChatId,
  blocked,
  isStreaming,
  agentProcessing,
  latestAssistantMessageForSwipes,
  latestMessageForEdit,
  touchSurfaceRef,
  onSetActiveSwipe,
  onRegenerate,
}: UseChatTranscriptShortcutsOptions) {
  const intuitiveSwipeNavigation = useUIStore((state) => state.intuitiveSwipeNavigation);
  const intuitiveSwipeRerollLatest = useUIStore((state) => state.intuitiveSwipeRerollLatest);
  const editLastMessageOnArrowUp = useUIStore((state) => state.editLastMessageOnArrowUp);

  const navigateLatestSwipe = useCallback(
    (direction: -1 | 1, options?: { allowReroll?: boolean }): boolean => {
      if (!activeChatId || blocked || isStreaming || agentProcessing || !latestAssistantMessageForSwipes) {
        return false;
      }

      const swipeCount = Math.max(
        latestAssistantMessageForSwipes.swipeCount ?? 0,
        latestAssistantMessageForSwipes.swipes?.length ?? 0,
        latestAssistantMessageForSwipes.swipePreviews?.length ?? 0,
        1,
      );
      const activeIndex = Math.max(0, Math.min(swipeCount - 1, latestAssistantMessageForSwipes.activeSwipeIndex ?? 0));

      if (direction === -1) {
        if (activeIndex <= 0) return false;
        onSetActiveSwipe(latestAssistantMessageForSwipes.id, activeIndex - 1);
        return true;
      }

      if (activeIndex < swipeCount - 1) {
        onSetActiveSwipe(latestAssistantMessageForSwipes.id, activeIndex + 1);
        return true;
      }

      if (options?.allowReroll && intuitiveSwipeRerollLatest) {
        void onRegenerate(latestAssistantMessageForSwipes.id);
        return true;
      }

      return false;
    },
    [
      activeChatId,
      agentProcessing,
      blocked,
      intuitiveSwipeRerollLatest,
      isStreaming,
      latestAssistantMessageForSwipes,
      onRegenerate,
      onSetActiveSwipe,
    ],
  );

  // Keyboard shortcuts: ArrowLeft / ArrowRight swipe navigation, ArrowUp quick-edit last message.
  useEffect(() => {
    if (!activeChatId || blocked) return;
    if (!intuitiveSwipeNavigation && !editLastMessageOnArrowUp) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (!intuitiveSwipeNavigation) return;
        if (shouldIgnoreSwipeTarget(event.target) || hasActiveTextSelection()) return;

        const direction: -1 | 1 = event.key === "ArrowLeft" ? -1 : 1;
        const allowReroll = direction === 1 && !event.repeat;
        if (navigateLatestSwipe(direction, { allowReroll })) {
          event.preventDefault();
        }
        return;
      }

      if (event.key === "ArrowUp") {
        if (!editLastMessageOnArrowUp || event.repeat || isStreaming || agentProcessing || !latestMessageForEdit) {
          return;
        }
        if (!isArrowUpEditTargetAllowed(event.target)) return;

        event.preventDefault();
        window.dispatchEvent(
          new CustomEvent("marinara:start-edit-message", {
            detail: { messageId: latestMessageForEdit.id },
          }),
        );
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeChatId,
    agentProcessing,
    blocked,
    editLastMessageOnArrowUp,
    intuitiveSwipeNavigation,
    isStreaming,
    latestMessageForEdit,
    navigateLatestSwipe,
  ]);

  // Single-finger horizontal touch swipe on the transcript surface.
  useEffect(() => {
    const surface = touchSurfaceRef?.current;
    if (!surface || !activeChatId || blocked || !intuitiveSwipeNavigation) return;

    let touchStart: { id: number; x: number; y: number } | null = null;

    function handleTouchStart(event: TouchEvent) {
      if (event.touches.length !== 1 || shouldIgnoreSwipeTarget(event.target)) {
        touchStart = null;
        return;
      }
      const touch = event.touches[0];
      if (!touch) return;
      touchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    }

    function handleTouchMove(event: TouchEvent) {
      if (event.touches.length !== 1) {
        touchStart = null;
      }
    }

    function handleTouchCancel() {
      touchStart = null;
    }

    function handleTouchEnd(event: TouchEvent) {
      const start = touchStart;
      touchStart = null;
      if (!start || event.touches.length > 0 || hasActiveTextSelection()) return;

      const touch = Array.from(event.changedTouches).find((item) => item.identifier === start.id);
      if (!touch) return;

      const deltaX = touch.clientX - start.x;
      const deltaY = touch.clientY - start.y;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);
      if (absX < TOUCH_SWIPE_MIN_DX_PX || absY > TOUCH_SWIPE_MAX_DY_PX) return;
      if (absX < absY * TOUCH_SWIPE_HORIZONTAL_RATIO) return;

      navigateLatestSwipe(deltaX < 0 ? 1 : -1, { allowReroll: true });
    }

    surface.addEventListener("touchstart", handleTouchStart, { passive: true });
    surface.addEventListener("touchmove", handleTouchMove, { passive: true });
    surface.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    surface.addEventListener("touchend", handleTouchEnd, { passive: true });

    return () => {
      surface.removeEventListener("touchstart", handleTouchStart);
      surface.removeEventListener("touchmove", handleTouchMove);
      surface.removeEventListener("touchcancel", handleTouchCancel);
      surface.removeEventListener("touchend", handleTouchEnd);
    };
  }, [activeChatId, blocked, intuitiveSwipeNavigation, navigateLatestSwipe, touchSurfaceRef]);
}
