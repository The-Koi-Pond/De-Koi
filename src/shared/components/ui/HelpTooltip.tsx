import { HelpCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "../../lib/utils";

interface HelpTooltipProps {
  text: string;
  size?: string | number;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
  wide?: boolean;
}

const VIEWPORT_PADDING = 8;
const TOOLTIP_GAP = 6;
const MAX_SUMMARY_LENGTH = 120;

function formatAccessibleLabel(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  const firstSentence = normalized.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? normalized;
  const summary =
    firstSentence.length > MAX_SUMMARY_LENGTH
      ? `${firstSentence.slice(0, MAX_SUMMARY_LENGTH - 3).trimEnd()}...`
      : firstSentence;
  return `Help: ${summary}`;
}

export function HelpTooltip({ text, size = "0.75rem", side = "top", className, wide = false }: HelpTooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const openedPassivelyRef = useRef(false);

  const [show, setShow] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  const close = () => {
    openedPassivelyRef.current = false;
    setShow(false);
  };

  useLayoutEffect(() => {
    if (!show) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }

    const trigger = triggerRef.current;
    const tip = tooltipRef.current;
    if (!trigger || !tip) return;

    const triggerRect = trigger.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let top = 0;
    let left = 0;

    if (side === "top") {
      left = triggerRect.left + triggerRect.width / 2 - tipRect.width / 2;
      top = triggerRect.top - tipRect.height - TOOLTIP_GAP;
      if (top < VIEWPORT_PADDING && triggerRect.bottom + TOOLTIP_GAP + tipRect.height <= viewportHeight) {
        top = triggerRect.bottom + TOOLTIP_GAP;
      }
    } else if (side === "bottom") {
      left = triggerRect.left + triggerRect.width / 2 - tipRect.width / 2;
      top = triggerRect.bottom + TOOLTIP_GAP;
      if (
        top + tipRect.height > viewportHeight - VIEWPORT_PADDING &&
        triggerRect.top - TOOLTIP_GAP - tipRect.height >= 0
      ) {
        top = triggerRect.top - tipRect.height - TOOLTIP_GAP;
      }
    } else if (side === "left") {
      left = triggerRect.left - tipRect.width - TOOLTIP_GAP;
      top = triggerRect.top + triggerRect.height / 2 - tipRect.height / 2;
    } else {
      left = triggerRect.right + TOOLTIP_GAP;
      top = triggerRect.top + triggerRect.height / 2 - tipRect.height / 2;
    }

    const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - tipRect.width - VIEWPORT_PADDING);
    const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - tipRect.height - VIEWPORT_PADDING);

    setCoords({
      left: Math.min(Math.max(VIEWPORT_PADDING, left), maxLeft),
      top: Math.min(Math.max(VIEWPORT_PADDING, top), maxTop),
      ready: true,
    });
  }, [show, side, text, wide]);

  useEffect(() => {
    if (!show) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (triggerRef.current?.contains(target) || tooltipRef.current?.contains(target))) {
        return;
      }
      close();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [show]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={formatAccessibleLabel(text)}
        aria-expanded={show}
        aria-controls={show ? tooltipId : undefined}
        aria-describedby={show ? tooltipId : undefined}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (show && openedPassivelyRef.current) {
            openedPassivelyRef.current = false;
            return;
          }
          openedPassivelyRef.current = false;
          setShow((prev) => !prev);
        }}
        onMouseEnter={() => {
          if (!show) {
            openedPassivelyRef.current = true;
            setShow(true);
          }
        }}
        onMouseLeave={close}
        onFocus={() => {
          if (!show) {
            openedPassivelyRef.current = true;
            setShow(true);
          }
        }}
        onBlur={close}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] max-md:h-11 max-md:w-11",
          className,
        )}
      >
        <HelpCircle size={size} aria-hidden="true" />
      </button>
      {show &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? "visible" : "hidden",
            }}
            className={cn(
              "pointer-events-none fixed z-[9999] rounded-lg border border-[var(--border)] bg-[var(--popover)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--popover-foreground)] shadow-lg",
              wide ? "max-w-xs" : "max-w-[15rem]",
            )}
          >
            {text}
          </div>,
          document.body,
        )}
    </>
  );
}

interface LabelWithHelpProps {
  label: string;
  help: string;
  className?: string;
}

export function LabelWithHelp({ label, help, className }: LabelWithHelpProps) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <span>{label}</span>
      <HelpTooltip text={help} />
    </span>
  );
}
