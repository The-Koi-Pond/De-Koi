import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useEscapeOverlay } from "../../hooks/use-escape-overlay";
import { cn } from "../../lib/utils";

export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

const VIEWPORT_INSET = 4;

function getEnabledMenuItems(menu: HTMLElement | null): HTMLButtonElement[] {
  if (!menu) return [];
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [position, setPosition] = useState(() => ({
    left: Math.max(VIEWPORT_INSET, x),
    top: Math.max(VIEWPORT_INSET, y),
  }));

  const handleEscape = useCallback(() => {
    onCloseRef.current();
    return true;
  }, []);

  useEscapeOverlay(handleEscape);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_INSET, window.innerWidth - rect.width - VIEWPORT_INSET);
    const maxTop = Math.max(VIEWPORT_INSET, window.innerHeight - rect.height - VIEWPORT_INSET);
    const left = Math.min(Math.max(VIEWPORT_INSET, x), maxLeft);
    const top = Math.min(Math.max(VIEWPORT_INSET, y), maxTop);
    setPosition({ left, top });
  }, [x, y, items.length]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = menuRef.current;
    const enabled = getEnabledMenuItems(menu);
    enabled[0]?.focus({ preventScroll: true });

    return () => {
      const active = document.activeElement;
      const focusMovedElsewhere = Boolean(active && active !== document.body && !menu?.contains(active));
      if (!focusMovedElsewhere && previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    let installed = false;
    const handleMouseDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    const handleDismiss = () => {
      onCloseRef.current();
    };

    const rafId = requestAnimationFrame(() => {
      installed = true;
      document.addEventListener("mousedown", handleMouseDown);
      window.addEventListener("scroll", handleDismiss, true);
      window.addEventListener("resize", handleDismiss);
    });

    return () => {
      cancelAnimationFrame(rafId);
      if (installed) {
        document.removeEventListener("mousedown", handleMouseDown);
        window.removeEventListener("scroll", handleDismiss, true);
        window.removeEventListener("resize", handleDismiss);
      }
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") {
      onCloseRef.current();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      const enabled = getEnabledMenuItems(menuRef.current);
      if (enabled.length === 0) return;

      event.preventDefault();
      event.stopPropagation();

      const currentIndex = enabled.indexOf(document.activeElement as HTMLButtonElement);
      let nextIndex = 0;
      if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = enabled.length - 1;
      } else if (event.key === "ArrowDown") {
        nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % enabled.length;
      } else {
        nextIndex = currentIndex < 0 ? enabled.length - 1 : (currentIndex - 1 + enabled.length) % enabled.length;
      }

      enabled[nextIndex]?.focus({ preventScroll: true });
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      onKeyDown={handleKeyDown}
      style={{
        position: "fixed",
        left: position.left,
        top: position.top,
        zIndex: 9999,
      }}
      className="min-w-[10rem] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1 text-xs text-[var(--popover-foreground)] shadow-xl backdrop-blur-md"
    >
      {items.map((item, index) => (
        <button
          key={`${item.label}-${index}`}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            if (item.disabled) return;
            item.onSelect();
            onClose();
          }}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus:outline-none focus-visible:bg-[var(--accent)] disabled:pointer-events-none disabled:opacity-45",
            item.destructive
              ? "text-[var(--destructive)] hover:bg-[var(--destructive)]/12 focus-visible:bg-[var(--destructive)]/12"
              : "text-[var(--popover-foreground)] hover:bg-[var(--accent)]",
          )}
        >
          {item.icon && <span className="shrink-0">{item.icon}</span>}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
