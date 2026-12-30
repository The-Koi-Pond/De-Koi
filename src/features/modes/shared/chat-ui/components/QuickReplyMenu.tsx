import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Zap } from "lucide-react";

import { cn } from "../../../../../shared/lib/utils";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
  CHAT_INPUT_ICON_BUTTON_READY_CLASS,
} from "./input-button-styles";

export interface QuickReplyAction {
  id: string;
  label: string;
  description?: string;
  icon: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  onSelect: () => void | Promise<void>;
}

interface QuickReplyMenuProps {
  actions: QuickReplyAction[];
  disabled?: boolean;
}

export function QuickReplyMenu({ actions, disabled = false }: QuickReplyMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const visibleActions = useMemo(() => actions.slice().reverse(), [actions]);

  const focusItemAt = useCallback(
    (startIndex: number, step: 1 | -1) => {
      const count = visibleActions.length;
      if (count === 0) return;
      for (let offset = 0; offset < count; offset += 1) {
        const idx = (startIndex + offset * step + count) % count;
        const candidate = visibleActions[idx];
        const el = itemRefs.current[idx];
        if (candidate && !candidate.disabled && el) {
          el.focus();
          return;
        }
      }
    },
    [visibleActions],
  );

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || containerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  if (actions.length === 0) return null;

  if (actions.length === 1) {
    const single = actions[0]!;
    const isActionDisabled = disabled || Boolean(single.disabled);
    const title = isActionDisabled && single.disabledReason ? single.disabledReason : single.label;

    return (
      <button
        type="button"
        disabled={isActionDisabled}
        onClick={() => {
          if (!isActionDisabled) void single.onSelect();
        }}
        title={title}
        aria-label={single.label}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          isActionDisabled ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS : CHAT_INPUT_ICON_BUTTON_READY_CLASS,
        )}
      >
        {single.icon}
      </button>
    );
  }

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const activeEl = document.activeElement;
    const currentIdx = itemRefs.current.findIndex((el) => el === activeEl);

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      focusItemAt(currentIdx < 0 ? 0 : currentIdx + 1, 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      focusItemAt(currentIdx < 0 ? visibleActions.length - 1 : currentIdx - 1, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusItemAt(0, 1);
    } else if (event.key === "End") {
      event.preventDefault();
      focusItemAt(visibleActions.length - 1, -1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      window.requestAnimationFrame(() => {
        focusItemAt(event.key === "ArrowUp" ? visibleActions.length - 1 : 0, event.key === "ArrowUp" ? -1 : 1);
      });
    }
  };

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label="Quick replies"
        title="Quick replies"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          disabled
            ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
            : open
              ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
              : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
        )}
      >
        <Zap size="0.9375rem" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Quick replies"
          onKeyDown={handleMenuKeyDown}
          className="absolute bottom-full left-1/2 z-[60] mb-2 flex w-60 max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-col gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1.5 text-[var(--card-foreground)] shadow-2xl"
        >
          {visibleActions.map((action, index) => {
            const isItemDisabled = Boolean(action.disabled);
            return (
              <button
                key={action.id}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                disabled={isItemDisabled}
                title={isItemDisabled && action.disabledReason ? action.disabledReason : action.label}
                onClick={() => {
                  if (isItemDisabled) return;
                  setOpen(false);
                  void action.onSelect();
                }}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                  isItemDisabled
                    ? "cursor-not-allowed opacity-45"
                    : "text-[var(--foreground)] hover:bg-[var(--accent)] focus:bg-[var(--accent)] focus:outline-none",
                )}
              >
                <span className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true">
                  {action.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-tight">{action.label}</span>
                  {(isItemDisabled && action.disabledReason) || action.description ? (
                    <span className="mt-0.5 block text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                      {isItemDisabled && action.disabledReason ? action.disabledReason : action.description}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
