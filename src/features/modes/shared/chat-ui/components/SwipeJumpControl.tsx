import { useEffect, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "../../../../../shared/lib/utils";

interface SwipeJumpControlProps {
  activeSwipeIndex: number;
  swipeCount: number;
  onSetActiveSwipe: (index: number) => void;
  onCreateNextSwipe?: () => void;
  className?: string;
  buttonClassName?: string;
  inputClassName?: string;
  iconSize?: string | number;
}

export function SwipeJumpControl({
  activeSwipeIndex,
  swipeCount,
  onSetActiveSwipe,
  onCreateNextSwipe,
  className,
  buttonClassName,
  inputClassName,
  iconSize = "0.75rem",
}: SwipeJumpControlProps) {
  const [draft, setDraft] = useState(() => String(activeSwipeIndex + 1));

  useEffect(() => {
    setDraft(String(activeSwipeIndex + 1));
  }, [activeSwipeIndex, swipeCount]);

  if (swipeCount <= 1) return null;

  const isFirst = activeSwipeIndex <= 0;
  const isLast = activeSwipeIndex >= swipeCount - 1;
  const canCreateNext = isLast && Boolean(onCreateNextSwipe);
  const nextDisabled = isLast && !onCreateNextSwipe;

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setDraft(raw);
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (parsed >= 1 && parsed <= swipeCount && parsed - 1 !== activeSwipeIndex) {
      onSetActiveSwipe(parsed - 1);
    }
  };

  const handleBlur = () => {
    setDraft(String(activeSwipeIndex + 1));
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    event.currentTarget.select();
  };

  const handleInputClick = (event: MouseEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      setDraft(String(activeSwipeIndex + 1));
      event.currentTarget.blur();
    }
  };

  const handlePrev = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!isFirst) onSetActiveSwipe(activeSwipeIndex - 1);
  };

  const handleNext = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!isLast) {
      onSetActiveSwipe(activeSwipeIndex + 1);
    } else if (onCreateNextSwipe) {
      onCreateNextSwipe();
    }
  };

  return (
    <div className={cn("inline-flex items-center gap-1 select-none", className)}>
      <button
        type="button"
        disabled={isFirst}
        onClick={handlePrev}
        aria-label="Previous swipe"
        title="Previous swipe"
        className={cn(
          "inline-flex items-center justify-center rounded p-0.5 transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-30",
          buttonClassName,
        )}
      >
        <ChevronLeft size={iconSize} aria-hidden="true" />
      </button>

      <div className="inline-flex items-center gap-0.5">
        <input
          type="text"
          inputMode="numeric"
          value={draft}
          onChange={handleInputChange}
          onBlur={handleBlur}
          onFocus={handleFocus}
          onClick={handleInputClick}
          onKeyDown={handleInputKeyDown}
          aria-label="Jump to swipe"
          className={cn(
            "h-6 w-10 rounded border border-[var(--border)] bg-[var(--secondary)]/60 px-1 text-center text-[0.6875rem] tabular-nums text-[var(--foreground)] outline-none focus:border-[var(--primary)]",
            inputClassName,
          )}
        />
        <span className="text-[0.6875rem] tabular-nums opacity-75">/{swipeCount}</span>
      </div>

      <span className="sr-only" aria-live="polite">
        Swipe {activeSwipeIndex + 1} of {swipeCount}
      </span>

      <button
        type="button"
        disabled={nextDisabled}
        onClick={handleNext}
        aria-label={canCreateNext ? "Generate next swipe" : "Next swipe"}
        title={canCreateNext ? "Generate next swipe" : "Next swipe"}
        className={cn(
          "inline-flex items-center justify-center rounded p-0.5 transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-30",
          buttonClassName,
        )}
      >
        <ChevronRight size={iconSize} aria-hidden="true" />
      </button>
    </div>
  );
}
