import { X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type TransitionEvent } from "react";

import { useEscapeOverlay } from "../../hooks/use-escape-overlay";
import { keepTabInside } from "../../lib/focus-trap";
import { cn } from "../../lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: string;
  onExited?: () => void;
}

export function Modal({ open, onClose, title, children, width = "max-w-md", onExited }: ModalProps) {
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const exitHandledRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onExitedRef = useRef(onExited);

  onCloseRef.current = onClose;
  onExitedRef.current = onExited;

  const [mounted, setMounted] = useState(open);
  const [animating, setAnimating] = useState<"enter" | "exit" | null>(null);

  const restoreFocus = useCallback(() => {
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previous && previous.isConnected) {
      previous.focus();
    }
  }, []);

  const handleEscape = useCallback(() => {
    onCloseRef.current();
    return true;
  }, []);

  useEscapeOverlay(handleEscape, open);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreFocus();
    }
  }, [open, restoreFocus]);

  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        restoreFocus();
      }
    };
  }, [restoreFocus]);

  useEffect(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (open) {
      exitHandledRef.current = false;
      setMounted(true);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setAnimating("enter");
      });
    } else if (mounted) {
      setAnimating("exit");
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [open, mounted]);

  useEffect(() => {
    if (open && mounted) {
      closeButtonRef.current?.focus();
    }
  }, [open, mounted]);

  const handleTransitionEnd = useCallback(
    (event: TransitionEvent<HTMLDivElement>) => {
      if (event.target !== overlayRef.current) return;
      if (animating !== "exit" || exitHandledRef.current) return;
      exitHandledRef.current = true;
      setMounted(false);
      setAnimating(null);
      onExitedRef.current?.();
    },
    [animating],
  );

  if (!mounted) return null;

  const isVisible = animating === "enter";

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-component="Modal"
      onClick={(event) => {
        if (event.target === overlayRef.current) {
          onClose();
        }
      }}
      onKeyDown={(event) => keepTabInside(event, panelRef.current)}
      onTransitionEnd={handleTransitionEnd}
      className={cn(
        "mari-modal mari-modal-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-3 backdrop-blur-sm transition-opacity duration-150 ease-out max-md:pt-[max(0.75rem,env(safe-area-inset-top))] max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        isVisible ? "opacity-100" : "opacity-0",
      )}
    >
      <div
        ref={panelRef}
        className={cn(
          "mari-modal-panel flex w-full min-w-0 max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl transition-[opacity,transform] duration-150 ease-out sm:max-h-[min(90dvh,52rem)]",
          width,
          isVisible ? "translate-y-0 scale-100 opacity-100" : "translate-y-1.5 scale-[0.97] opacity-0",
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3 sm:px-5">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold text-[var(--foreground)]">
            {title}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="de-koi-icon-target shrink-0 rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <X size="1rem" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>
  );
}
