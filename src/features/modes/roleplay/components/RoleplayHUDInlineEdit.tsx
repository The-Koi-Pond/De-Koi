import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";

const TOUCH_DOUBLE_TAP_MS = 350;
const TOUCH_PREVIEW_DURATION_MS = 2500;
const VIEWPORT_MARGIN_PX = 8;
const PREVIEW_GAP_PX = 6;

interface InlinePreviewPortalProps {
  open: boolean;
  value: string;
  anchorRef: RefObject<HTMLElement | null>;
}

function InlinePreviewPortal({ open, value, anchorRef }: InlinePreviewPortalProps) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: VIEWPORT_MARGIN_PX,
    left: VIEWPORT_MARGIN_PX,
    visibility: "hidden",
  });

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxWidth = Math.min(224, Math.max(120, viewportWidth - 16));
    const anchorRect = anchor.getBoundingClientRect();
    const previewRect = previewRef.current?.getBoundingClientRect();
    const previewWidth = Math.min(maxWidth, previewRect?.width || maxWidth);
    const previewHeight = previewRect?.height || 28;

    const spaceAbove = anchorRect.top - VIEWPORT_MARGIN_PX;
    const spaceBelow = viewportHeight - anchorRect.bottom - VIEWPORT_MARGIN_PX;
    const placeAbove = spaceAbove >= previewHeight + PREVIEW_GAP_PX || spaceAbove > spaceBelow;

    const rawTop = placeAbove ? anchorRect.top - previewHeight - PREVIEW_GAP_PX : anchorRect.bottom + PREVIEW_GAP_PX;
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, viewportHeight - previewHeight - VIEWPORT_MARGIN_PX);
    const clampedTop = Math.max(VIEWPORT_MARGIN_PX, Math.min(rawTop, maxTop));

    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - previewWidth - VIEWPORT_MARGIN_PX);
    const clampedLeft = Math.max(VIEWPORT_MARGIN_PX, Math.min(anchorRect.left, maxLeft));

    setStyle({
      position: "fixed",
      top: Math.round(clampedTop),
      left: Math.round(clampedLeft),
      maxWidth,
      visibility: "visible",
    });
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open || !value) return;

    updatePosition();

    const handleReposition = () => updatePosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, { capture: true, passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(handleReposition);
      if (anchorRef.current) observer.observe(anchorRef.current);
      if (previewRef.current) observer.observe(previewRef.current);
    }

    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, { capture: true });
      observer?.disconnect();
    };
  }, [anchorRef, open, updatePosition, value]);

  if (!open || !value || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={previewRef}
      data-roleplay-inline-preview=""
      style={style}
      className="pointer-events-none fixed z-[10000] break-words rounded-md border border-[var(--border)] bg-[var(--popover,var(--card))] px-2 py-1 text-[0.6875rem] leading-snug text-[var(--popover-foreground,var(--foreground))] shadow-lg backdrop-blur-md"
    >
      {value}
    </div>,
    document.body,
  );
}

interface InlineEditProps {
  value: string;
  onSave: (value: string) => void;
  placeholder?: string;
  className?: string;
  scrollOnHover?: boolean;
}

export function InlineEdit({ value, onSave, placeholder, className, scrollOnHover = false }: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [showTip, setShowTip] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isTouchRef = useRef(false);
  const lastTapRef = useRef(0);
  const tipTimerRef = useRef<number | null>(null);

  const clearTipTimer = useCallback(() => {
    if (tipTimerRef.current !== null) {
      window.clearTimeout(tipTimerRef.current);
      tipTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTipTimer();
    };
  }, [clearTipTimer]);

  useEffect(() => {
    if (!editing) {
      setDraft(value);
    }
  }, [editing, value]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const enterEdit = useCallback(() => {
    clearTipTimer();
    setShowTip(false);
    setDraft(value);
    setEditing(true);
  }, [clearTipTimer, value]);

  const commit = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed !== value) {
      onSave(trimmed);
    }
    setEditing(false);
  }, [draft, onSave, value]);

  const cancel = useCallback(() => {
    setDraft(value);
    setEditing(false);
  }, [value]);

  const handleTouchStart = useCallback(() => {
    isTouchRef.current = true;
  }, []);

  const handleClick = useCallback(() => {
    if (isTouchRef.current) {
      isTouchRef.current = false;
      const now = Date.now();
      if (now - lastTapRef.current <= TOUCH_DOUBLE_TAP_MS) {
        lastTapRef.current = 0;
        enterEdit();
        return;
      }
      lastTapRef.current = now;
      clearTipTimer();
      setShowTip(true);
      tipTimerRef.current = window.setTimeout(() => {
        setShowTip(false);
        tipTimerRef.current = null;
      }, TOUCH_PREVIEW_DURATION_MS);
      return;
    }

    enterEdit();
  }, [clearTipTimer, enterEdit]);

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        className={cn(
          "w-full min-w-0 rounded border border-[var(--primary)]/50 bg-[var(--background)] px-1 py-0.5 text-[0.6875rem] text-[var(--foreground)] outline-none focus:ring-1 focus:ring-[var(--primary)]",
          className,
        )}
      />
    );
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onTouchStart={handleTouchStart}
        onClick={handleClick}
        title={value || undefined}
        aria-label={value || placeholder}
        className={cn(
          "group relative flex min-w-0 max-w-full items-center gap-1 rounded px-0.5 text-left transition-colors hover:bg-[var(--accent)]/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)]",
          className,
        )}
      >
        {scrollOnHover && value ? (
          <span className="roleplay-hud-scroll-field block min-w-0 flex-1 overflow-hidden whitespace-nowrap">
            <span className={cn("roleplay-hud-scroll-track", showTip && "roleplay-hud-scroll-track--active")}>
              <span className="pr-6">{value}</span>
              <span className="pr-6" aria-hidden="true">
                {value}
              </span>
            </span>
          </span>
        ) : (
          <span className={cn("min-w-0 flex-1 truncate", !value && "italic text-[var(--muted-foreground)]/60")}>
            {value || placeholder || "—"}
          </span>
        )}
        <Pencil
          size="0.5625rem"
          aria-hidden="true"
          className="shrink-0 text-[var(--muted-foreground)] opacity-0 transition-opacity group-hover:opacity-70 group-focus-visible:opacity-70"
        />
      </button>
      <InlinePreviewPortal open={showTip} value={value} anchorRef={buttonRef} />
    </>
  );
}
