import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { TrackerPanelSide } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import type { TrackerProfileSide } from "../lib/tracker-profile-layout";
import {
  TRACKER_FLOATING_THOUGHT_DOT_CLASS,
  TRACKER_FLOATING_THOUGHT_EDIT_CLASS,
  TRACKER_FLOATING_THOUGHT_OVERLAY_CLASS,
  TRACKER_FLOATING_THOUGHT_SURFACE_CLASS,
  TRACKER_FLOATING_THOUGHT_TAIL_CORE_CLASS,
  TRACKER_FLOATING_THOUGHT_TAIL_NODE_CLASS,
  TRACKER_FLOATING_THOUGHT_TEXT_CLASS,
  TRACKER_FLOATING_THOUGHT_TOP_RULE_CLASS,
  TRACKER_INLINE_THOUGHT_EDIT_CLASS,
  TRACKER_INLINE_THOUGHT_OVERLAY_CLASS,
  TRACKER_INLINE_THOUGHT_SURFACE_CLASS,
  TRACKER_INLINE_THOUGHT_TAIL_DOT_CLASS,
  TRACKER_INLINE_THOUGHT_TAIL_NODE_CLASS,
  TRACKER_INLINE_THOUGHT_TEXT_CLASS,
  TRACKER_PROFILE_THOUGHT_BUBBLE_EDIT_CLASS,
  TRACKER_PROFILE_THOUGHT_BUBBLE_OVERLAY_CLASS,
  TRACKER_PROFILE_THOUGHT_BUBBLE_SURFACE_CLASS,
  TRACKER_PROFILE_THOUGHT_BUBBLE_TEXT_CLASS,
} from "./CharacterThoughtBubble.styles";
import { TRACKER_TEXT_MICRO } from "./tracker-data-sidebar.constants";
import { InlineEdit } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";

export interface InlineThoughtBubbleProps {
  value?: string | null;
  thoughts?: string | null;
  onSave?: (thoughts: string) => void;
  variant?: "default" | "featured";
  tailSide?: TrackerProfileSide;
  placeholder?: string;
  className?: string;
  motionStyle?: CSSProperties;
}

export function InlineThoughtBubble({
  value,
  thoughts,
  onSave,
  variant = "default",
  tailSide = "left",
  placeholder = "Add thoughts...",
  className,
  motionStyle,
}: InlineThoughtBubbleProps) {
  const content = value ?? thoughts;
  const isFeatured = variant === "featured";
  const surfaceClass = isFeatured ? TRACKER_PROFILE_THOUGHT_BUBBLE_SURFACE_CLASS : TRACKER_INLINE_THOUGHT_SURFACE_CLASS;
  const overlayClass = isFeatured ? TRACKER_PROFILE_THOUGHT_BUBBLE_OVERLAY_CLASS : TRACKER_INLINE_THOUGHT_OVERLAY_CLASS;
  const editClass = isFeatured ? TRACKER_PROFILE_THOUGHT_BUBBLE_EDIT_CLASS : TRACKER_INLINE_THOUGHT_EDIT_CLASS;
  const textClass = isFeatured ? TRACKER_PROFILE_THOUGHT_BUBBLE_TEXT_CLASS : TRACKER_INLINE_THOUGHT_TEXT_CLASS;

  return (
    <div data-component="InlineThoughtBubble" style={motionStyle} className={cn("relative min-w-0", className)}>
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none flex items-center gap-1 px-2 pb-0.5",
          tailSide === "right" ? "justify-end" : "justify-start",
        )}
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full border",
            TRACKER_INLINE_THOUGHT_TAIL_DOT_CLASS,
            tailSide === "right" ? "order-2" : "order-1",
          )}
        />
        <span
          className={cn(
            "h-2 w-2 rounded-full border",
            TRACKER_INLINE_THOUGHT_TAIL_NODE_CLASS,
            tailSide === "right" ? "order-1" : "order-2",
          )}
        />
      </div>
      <div className={cn("relative overflow-hidden rounded-[0.75rem] border px-2 py-1", surfaceClass)}>
        <div
          aria-hidden="true"
          className={cn("pointer-events-none absolute inset-0 rounded-[inherit]", overlayClass)}
        />
        {onSave ? (
          <InlineEdit
            value={content}
            onSave={onSave}
            placeholder={placeholder}
            fullPreview
            className={cn("relative z-[1] w-full px-0.5 py-0 italic", TRACKER_TEXT_MICRO, editClass)}
          />
        ) : (
          <p className={cn("relative z-[1] whitespace-pre-wrap break-words italic", TRACKER_TEXT_MICRO, textClass)}>
            {visibleText(content, "")}
          </p>
        )}
      </div>
    </div>
  );
}

const VIEWPORT_MARGIN_PX = 6;
const ANCHOR_GAP_PX = 10;

function getAdaptiveThoughtWidth(text: string | null | undefined): number {
  const length = (text ?? "").trim().length;
  if (length <= 12) return 140;
  if (length <= 24) return 176;
  if (length <= 132) return 228;
  if (length <= 240) return 268;
  return 304;
}

export interface ExternalThoughtBubbleProps {
  anchorRef: RefObject<HTMLElement | null>;
  bubbleRef?: RefObject<HTMLDivElement | null>;
  panelSide: TrackerPanelSide;
  value?: string | null;
  thoughts?: string | null;
  onSave?: (thoughts: string) => void;
  placeholder?: string;
  characterName?: string;
  className?: string;
  style?: CSSProperties;
}

export function ExternalThoughtBubble({
  anchorRef,
  bubbleRef,
  panelSide,
  value,
  thoughts,
  onSave,
  placeholder = "Add thoughts...",
  characterName,
  className,
  style,
}: ExternalThoughtBubbleProps) {
  const content = value ?? thoughts;
  const localRef = useRef<HTMLDivElement | null>(null);
  const outsideSide: TrackerProfileSide = panelSide === "left" ? "right" : "left";
  const [layout, setLayout] = useState<{ top: number; left: number; width: number; ready: boolean }>({
    top: VIEWPORT_MARGIN_PX,
    left: VIEWPORT_MARGIN_PX,
    width: getAdaptiveThoughtWidth(content),
    ready: false,
  });

  const setCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      localRef.current = node;
      if (bubbleRef && "current" in bubbleRef) {
        (bubbleRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [bubbleRef],
  );

  const updatePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const anchor = anchorRef.current;
    if (!anchor) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxAllowedWidth = Math.max(120, viewportWidth - VIEWPORT_MARGIN_PX * 2);
    const width = Math.min(getAdaptiveThoughtWidth(content), maxAllowedWidth);

    const anchorRect = anchor.getBoundingClientRect();
    const bubbleHeight = localRef.current?.getBoundingClientRect().height ?? 72;

    const rawLeft =
      outsideSide === "right" ? anchorRect.right + ANCHOR_GAP_PX : anchorRect.left - ANCHOR_GAP_PX - width;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - VIEWPORT_MARGIN_PX - width);
    const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(rawLeft, maxLeft));

    const rawTop = anchorRect.top + 6;
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, viewportHeight - VIEWPORT_MARGIN_PX - bubbleHeight);
    const top = Math.max(VIEWPORT_MARGIN_PX, Math.min(rawTop, maxTop));

    setLayout((current) => {
      if (
        current.ready &&
        Math.abs(current.top - top) < 0.5 &&
        Math.abs(current.left - left) < 0.5 &&
        Math.abs(current.width - width) < 0.5
      ) {
        return current;
      }
      return { top, left, width, ready: true };
    });
  }, [anchorRef, content, outsideSide]);

  useLayoutEffect(() => {
    updatePosition();

    const anchor = anchorRef.current;
    const bubble = localRef.current;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(updatePosition);
      if (anchor) observer.observe(anchor);
      if (bubble) observer.observe(bubble);
    }

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchorRef, updatePosition]);

  if (typeof document === "undefined") return null;

  const tailOnLeft = outsideSide === "right";

  return createPortal(
    <div
      ref={setCombinedRef}
      data-component="ExternalThoughtBubble"
      role="dialog"
      aria-label={characterName ? `${characterName} thoughts` : "Character thoughts"}
      className={cn("fixed z-[60] pointer-events-auto", className)}
      style={{
        top: `${layout.top}px`,
        left: `${layout.left}px`,
        width: `${layout.width}px`,
        visibility: layout.ready ? "visible" : "hidden",
        ...style,
      }}
    >
      <div className="relative">
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-3 flex items-center gap-1",
            tailOnLeft ? "-left-3 flex-row" : "-right-3 flex-row-reverse",
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", TRACKER_FLOATING_THOUGHT_DOT_CLASS)} />
          <span
            className={cn(
              "relative flex h-2.5 w-2.5 items-center justify-center rounded-full",
              TRACKER_FLOATING_THOUGHT_TAIL_NODE_CLASS,
            )}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full", TRACKER_FLOATING_THOUGHT_TAIL_CORE_CLASS)} />
          </span>
        </div>

        <div
          className={cn(
            "relative overflow-hidden rounded-[1rem] border px-2.5 py-2",
            TRACKER_FLOATING_THOUGHT_SURFACE_CLASS,
          )}
        >
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-0 rounded-[inherit]",
              TRACKER_FLOATING_THOUGHT_OVERLAY_CLASS,
            )}
          />
          <div
            aria-hidden="true"
            className={cn("pointer-events-none absolute inset-x-4 top-0 h-px", TRACKER_FLOATING_THOUGHT_TOP_RULE_CLASS)}
          />
          {onSave ? (
            <InlineEdit
              value={content}
              onSave={onSave}
              placeholder={placeholder}
              fullPreview
              className={cn(
                "relative z-[1] w-full px-0.5 py-0 italic",
                TRACKER_TEXT_MICRO,
                TRACKER_FLOATING_THOUGHT_EDIT_CLASS,
              )}
            />
          ) : (
            <p
              className={cn(
                "relative z-[1] whitespace-pre-wrap break-words italic",
                TRACKER_TEXT_MICRO,
                TRACKER_FLOATING_THOUGHT_TEXT_CLASS,
              )}
            >
              {visibleText(content, "")}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
