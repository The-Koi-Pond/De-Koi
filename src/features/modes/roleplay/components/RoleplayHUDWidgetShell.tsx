import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { TrackerPanelIcon } from "../../../../shared/components/ui/TrackerPanelIcon";
import { usePageActivity } from "../../../../shared/hooks/use-page-activity";
import { cn } from "../../../../shared/lib/utils";
import type { HudPosition } from "../../../../shared/stores/ui.store";

const VIEWPORT_MARGIN_PX = 8;
const POPOVER_GAP_PX = 4;
const MOBILE_BREAKPOINT_PX = 768;

export const MOBILE_HUD_BTN =
  "flex h-7 items-center justify-center gap-1 rounded-md border border-[var(--border)]/70 bg-[var(--card)]/85 px-1.5 text-[0.6875rem] text-[var(--foreground)] shadow-sm backdrop-blur-md transition-colors hover:bg-[var(--accent)]/80 shrink-0";

export const WIDGET =
  "relative flex h-8 min-w-[2rem] items-center justify-center rounded-lg border border-[var(--border)]/70 bg-[var(--card)]/85 px-1.5 text-[var(--foreground)] shadow-sm backdrop-blur-md transition-colors hover:bg-[var(--accent)]/80 md:h-10 md:w-10 md:px-0 shrink-0";

export function DeferredHUDPanelFallback({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center px-3 py-4 text-[0.625rem] text-[var(--muted-foreground)]">
      Loading {label}…
    </div>
  );
}

export function TrackerPanelToggleButton({ onToggle }: { onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      data-tracker-panel-toggle="roleplay-hud"
      title="Show Tracker Panel"
      aria-label="Show Tracker Panel"
      className={cn(WIDGET, "cursor-pointer")}
    >
      <TrackerPanelIcon size="1.25rem" strokeWidth={1.95} className="shrink-0" />
      <span className="sr-only">Tracker Panel</span>
    </button>
  );
}

export function getWidgetPreviewFontSize(label: string, min = 3.5, max = 6, widthFactor = 60): number {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const longestWord = words.reduce((longest, word) => Math.max(longest, word.length), 1);
  return Math.max(min, Math.min(max, widthFactor / Math.max(longestWord, 1)));
}

export function useCyclingWidgetIndex(itemCount: number, intervalMs = 3000) {
  const isPageActive = usePageActivity();
  const [cycleIdx, setCycleIdx] = useState(0);
  const [animKey, setAnimKey] = useState(0);

  useEffect(() => {
    if (itemCount <= 0) {
      setCycleIdx(0);
      return;
    }
    setCycleIdx((prev) => (prev >= itemCount ? 0 : prev));
  }, [itemCount]);

  useEffect(() => {
    if (itemCount <= 1 || !isPageActive) return;

    const timer = window.setInterval(() => {
      setCycleIdx((prev) => (prev + 1) % itemCount);
      setAnimKey((prev) => prev + 1);
    }, intervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [intervalMs, isPageActive, itemCount]);

  return { animKey, cycleIdx };
}

type WidgetPopoverPlacement = "bottom" | "left" | "right";

export function useWidgetPopoverController(layout: HudPosition) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((prev) => !prev), []);

  const placement: WidgetPopoverPlacement = layout === "left" ? "right" : layout === "right" ? "left" : "bottom";

  return {
    open,
    setOpen,
    buttonRef,
    close,
    toggle,
    placement,
  };
}

interface WidgetPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  placement?: WidgetPopoverPlacement;
  children: ReactNode;
  className?: string;
}

export function WidgetPopover({
  open,
  onClose,
  anchorRef,
  placement = "bottom",
  children,
  className,
}: WidgetPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: VIEWPORT_MARGIN_PX,
    left: VIEWPORT_MARGIN_PX,
  });

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const anchorRect = anchor.getBoundingClientRect();
    const popoverRect = popoverRef.current?.getBoundingClientRect();

    const maxAllowedWidth = Math.max(0, viewportWidth - VIEWPORT_MARGIN_PX * 2);
    const popoverWidth = Math.min(popoverRect?.width || 288, maxAllowedWidth);
    const popoverHeight = popoverRect?.height || 0;

    let left = anchorRect.left;
    let top = anchorRect.bottom + POPOVER_GAP_PX;

    if (placement === "right") {
      left = anchorRect.right + POPOVER_GAP_PX;
      top = anchorRect.top;
    } else if (placement === "left") {
      left = anchorRect.left - popoverWidth - POPOVER_GAP_PX;
      top = anchorRect.top;
    } else if (viewportWidth < MOBILE_BREAKPOINT_PX) {
      left = Math.round((viewportWidth - popoverWidth) / 2);
      top = anchorRect.bottom + POPOVER_GAP_PX;
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - popoverWidth - VIEWPORT_MARGIN_PX);
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, viewportHeight - popoverHeight - VIEWPORT_MARGIN_PX);

    setStyle({
      position: "fixed",
      left: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(left, maxLeft))),
      top: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(top, maxTop))),
    });
  }, [anchorRef, placement]);

  useLayoutEffect(() => {
    if (!open) return;

    updatePosition();

    const handleReposition = () => updatePosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, { capture: true, passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function" && popoverRef.current) {
      observer = new ResizeObserver(handleReposition);
      observer.observe(popoverRef.current);
    }

    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, { capture: true });
      observer?.disconnect();
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    let closeFrame: number | null = null;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) {
        return;
      }
      if (closeFrame !== null) {
        window.cancelAnimationFrame(closeFrame);
      }
      closeFrame = window.requestAnimationFrame(() => {
        closeFrame = null;
        onClose();
      });
    };

    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      if (closeFrame !== null) {
        window.cancelAnimationFrame(closeFrame);
      }
    };
  }, [anchorRef, onClose, open]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      style={style}
      className={cn(
        "fixed z-[9999] max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--border)] bg-[var(--popover,var(--card))] text-[var(--popover-foreground,var(--foreground))] shadow-xl backdrop-blur-md",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
