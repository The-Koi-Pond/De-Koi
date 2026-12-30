import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { getFiniteNumberInputValue } from "../../../../shared/lib/number-input";
import { cn } from "../../../../shared/lib/utils";
import { TRACKER_TEXT_MICRO, TRACKER_TEXT_ROW } from "./tracker-data-sidebar.constants";
import { getNumberValueWidth } from "./tracker-display.helpers";
import "../styles/profile-chrome.css";

export const TRACKER_PROFILE_CARD_FRAME_CLASS = "tracker-profile-card-frame";
export const TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS = "tracker-profile-body-tone-overlay";
export const TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS = "tracker-profile-body-bottom-rule";
export const TRACKER_PROFILE_SURFACE_TEXTURE_CLASS = "tracker-profile-surface-texture";
export const TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS = "tracker-profile-surface-top-rule";
export const TRACKER_PROFILE_FIELD_TILE_CLASS = "tracker-profile-field-tile";
export const TRACKER_PROFILE_STATUS_STRIP_CLASS = "tracker-profile-status-strip";
const TRACKER_PROFILE_EMPTY_SURFACE_CLASS = "tracker-profile-empty-surface";

export interface FittedTextProps {
  children: ReactNode;
  className?: string;
  minScale?: number;
  align?: "left" | "center" | "right";
  title?: string;
}

export function FittedText({ children, className, minScale = 0.72, align = "left", title }: FittedTextProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [scale, setScale] = useState(1);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const text = textRef.current;
    if (!container || !text) return;

    const previousFontSize = text.style.fontSize;
    text.style.fontSize = "";
    const available = container.clientWidth;
    const natural = text.scrollWidth;
    text.style.fontSize = previousFontSize;

    const clampedMin = Math.max(0.5, Math.min(1, minScale));
    const nextScale =
      available > 0 && natural > available + 0.5
        ? Math.max(clampedMin, Math.min(1, Math.floor((available / natural) * 1000) / 1000))
        : 1;

    setScale((current) => (Math.abs(current - nextScale) < 0.005 ? current : nextScale));
  }, [minScale]);

  useLayoutEffect(() => {
    measure();
    const container = containerRef.current;
    if (!container) return;

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(measure);
      observer.observe(container);
      return () => observer.disconnect();
    }

    if (typeof window !== "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    return undefined;
  }, [children, measure]);

  return (
    <span
      ref={containerRef}
      title={title}
      className={cn(
        "flex min-w-0 max-w-full items-center overflow-hidden",
        align === "center"
          ? "justify-center text-center"
          : align === "right"
            ? "justify-end text-right"
            : "justify-start text-left",
        className,
      )}
    >
      <span
        ref={textRef}
        className="block max-w-full truncate whitespace-nowrap"
        style={scale < 1 ? { fontSize: `calc(1em * ${scale})` } : undefined}
      >
        {children}
      </span>
    </span>
  );
}

export interface InlineEditProps {
  value: string | null | undefined;
  onSave?: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  title?: string;
  ariaLabel?: string;
  fitPreview?: boolean;
  fitMinScale?: number;
  fitAlign?: "left" | "center" | "right";
  scrollOnHover?: boolean;
  previewLineCount?: 2 | 3 | 4 | "full";
  twoLinePreview?: boolean;
  threeLinePreview?: boolean;
  fullPreview?: boolean;
  showEditHint?: boolean;
  editHintMode?: "inline" | "overlay";
  disabled?: boolean;
}

export function InlineEdit({
  value,
  onSave,
  placeholder,
  className,
  inputClassName,
  title,
  ariaLabel,
  fitPreview = false,
  fitMinScale = 0.72,
  fitAlign = "left",
  scrollOnHover = false,
  previewLineCount,
  twoLinePreview = false,
  threeLinePreview = false,
  fullPreview = false,
  showEditHint = true,
  editHintMode = "inline",
  disabled = false,
}: InlineEditProps) {
  const currentValue = value === null || value === undefined ? "" : String(value);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(currentValue);
  const [hoverScrollOffset, setHoverScrollOffset] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewContainerRef = useRef<HTMLSpanElement | null>(null);
  const previewTextRef = useRef<HTMLSpanElement | null>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(currentValue);
  }, [currentValue, editing]);

  useEffect(() => {
    if (!editing) return;
    committedRef.current = false;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const commit = useCallback(() => {
    if (committedRef.current) return;
    committedRef.current = true;
    const trimmed = draft.trim();
    if (trimmed !== currentValue) {
      onSave?.(trimmed);
    }
    setEditing(false);
  }, [currentValue, draft, onSave]);

  const cancel = useCallback(() => {
    committedRef.current = true;
    setDraft(currentValue);
    setEditing(false);
  }, [currentValue]);

  const startHoverScroll = useCallback(() => {
    if (!scrollOnHover) return;
    const container = previewContainerRef.current;
    const text = previewTextRef.current;
    if (!container || !text) return;
    const overflow = Math.ceil(text.scrollWidth - container.clientWidth);
    setHoverScrollOffset(overflow > 2 ? overflow : 0);
  }, [scrollOnHover]);

  const stopHoverScroll = useCallback(() => {
    if (hoverScrollOffset !== 0) setHoverScrollOffset(0);
  }, [hoverScrollOffset]);

  const resolvedLineCount = previewLineCount ?? (fullPreview ? "full" : threeLinePreview ? 3 : twoLinePreview ? 2 : 1);
  const isMultiline = resolvedLineCount !== 1;
  const hasValue = currentValue.trim().length > 0;
  const displayText = hasValue ? currentValue : (placeholder ?? "");
  const effectiveTitle = title ?? (hasValue ? currentValue : placeholder);

  const multilineClass =
    resolvedLineCount === "full"
      ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
      : resolvedLineCount === 4
        ? "line-clamp-4 whitespace-normal break-words [overflow-wrap:anywhere]"
        : resolvedLineCount === 3
          ? "line-clamp-3 whitespace-normal break-words [overflow-wrap:anywhere]"
          : resolvedLineCount === 2
            ? "line-clamp-2 whitespace-normal break-words [overflow-wrap:anywhere]"
            : "truncate whitespace-nowrap";

  const scrollDurationMs = Math.max(600, Math.min(4500, hoverScrollOffset * 28));
  const scrollStyle: CSSProperties | undefined =
    scrollOnHover && !isMultiline && !fitPreview
      ? {
          transform: hoverScrollOffset > 0 ? `translateX(-${hoverScrollOffset}px)` : "translateX(0px)",
          transition:
            hoverScrollOffset > 0 ? `transform ${scrollDurationMs}ms linear 120ms` : "transform 180ms ease-out",
        }
      : undefined;

  const previewNode = fitPreview ? (
    <FittedText
      minScale={fitMinScale}
      align={fitAlign}
      className={cn(
        "min-w-0 flex-1",
        !hasValue && "italic text-[color:var(--tracker-inline-muted,var(--muted-foreground))]",
      )}
    >
      {displayText}
    </FittedText>
  ) : (
    <span
      ref={previewContainerRef}
      className={cn(
        "block min-w-0 flex-1 overflow-hidden",
        !hasValue && "italic text-[color:var(--tracker-inline-muted,var(--muted-foreground))]",
      )}
    >
      <span
        ref={previewTextRef}
        className={cn(
          scrollOnHover && !isMultiline ? "inline-block whitespace-nowrap align-middle" : cn("block", multilineClass),
        )}
        style={scrollStyle}
      >
        {displayText}
      </span>
    </span>
  );

  if (!onSave || disabled) {
    return (
      <span
        title={effectiveTitle}
        onMouseEnter={startHoverScroll}
        onMouseLeave={stopHoverScroll}
        className={cn(
          "inline-flex min-w-0 items-center text-left text-[color:var(--tracker-inline-foreground,var(--foreground))]",
          TRACKER_TEXT_ROW,
          className,
        )}
      >
        {previewNode}
      </span>
    );
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        onBlur={commit}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder ?? "Edit value"}
        className={cn(
          "w-full min-w-0 rounded-[2px] border border-[var(--primary)]/55 bg-[var(--background)]/88 px-1 py-0 text-[color:var(--tracker-inline-foreground,var(--foreground))] outline-none ring-1 ring-[var(--primary)]/35",
          TRACKER_TEXT_ROW,
          className,
          inputClassName,
        )}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      onMouseEnter={startHoverScroll}
      onMouseLeave={stopHoverScroll}
      onFocus={startHoverScroll}
      onBlur={stopHoverScroll}
      title={effectiveTitle}
      aria-label={ariaLabel ?? (effectiveTitle ? `${effectiveTitle}. Click to edit.` : "Click to edit")}
      className={cn(
        "group/edit relative inline-flex min-w-0 cursor-text items-center gap-1 rounded-[2px] text-left text-[color:var(--tracker-inline-foreground,var(--foreground))] transition-colors hover:bg-[var(--accent)]/24 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)]",
        isMultiline && "items-start",
        TRACKER_TEXT_ROW,
        className,
      )}
    >
      {previewNode}
      {showEditHint && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none text-[color:var(--tracker-inline-muted,var(--muted-foreground))] opacity-0 transition-opacity group-hover/edit:opacity-75 group-focus-visible/edit:opacity-75",
            editHintMode === "overlay" ? "absolute right-0.5 top-0.5" : "shrink-0",
          )}
        >
          <Pencil size="0.5625rem" />
        </span>
      )}
    </button>
  );
}

export interface InlineNumberProps {
  value: number;
  onChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

export function InlineNumber({
  value,
  onChange,
  min,
  max,
  step = 1,
  className,
  title,
  ariaLabel,
  disabled = false,
}: InlineNumberProps) {
  const safeValue = Number.isFinite(value) ? value : 0;

  if (!onChange || disabled) {
    return (
      <span
        title={title}
        className={cn(
          "inline-block tabular-nums text-[color:var(--tracker-inline-number,var(--foreground))]",
          TRACKER_TEXT_MICRO,
          className,
        )}
      >
        {safeValue}
      </span>
    );
  }

  return (
    <input
      type="number"
      value={safeValue}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        const next = getFiniteNumberInputValue(event.currentTarget.valueAsNumber, 0, { min, max });
        onChange(next);
      }}
      title={title}
      aria-label={ariaLabel ?? title ?? "Numeric value"}
      style={{ width: getNumberValueWidth(safeValue) }}
      className={cn(
        "min-w-[1.25rem] rounded-[2px] bg-transparent px-0.5 text-center tabular-nums text-[color:var(--tracker-inline-number,var(--foreground))] outline-none transition-colors hover:bg-[var(--accent)]/24 focus:bg-[var(--background)]/75 focus:ring-1 focus:ring-[var(--primary)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        TRACKER_TEXT_MICRO,
        className,
      )}
    />
  );
}

export interface AddRowButtonProps {
  onClick: () => void;
  label?: string;
  title?: string;
  className?: string;
  disabled?: boolean;
}

export function AddRowButton({ onClick, label = "Add", title, className, disabled = false }: AddRowButtonProps) {
  const effectiveTitle = title ?? label;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={effectiveTitle}
      aria-label={effectiveTitle}
      className={cn(
        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--primary)]/14 hover:text-[var(--primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
    >
      <Plus size="0.6875rem" />
    </button>
  );
}

export interface SectionIconButtonProps {
  icon?: ReactNode;
  children?: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  title: string;
  ariaLabel?: string;
  tone?: "utility" | "feature";
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}

export function SectionIconButton({
  icon,
  children,
  onClick,
  title,
  ariaLabel,
  tone = "utility",
  pressed,
  disabled = false,
  className,
}: SectionIconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={pressed}
      disabled={disabled}
      className={cn(
        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-45",
        tone === "feature"
          ? pressed
            ? "bg-[var(--primary)]/18 text-[var(--primary)] ring-1 ring-inset ring-[var(--primary)]/40 hover:bg-[var(--primary)]/24"
            : "text-[var(--muted-foreground)] hover:bg-[var(--primary)]/12 hover:text-[var(--primary)]"
          : pressed
            ? "bg-[var(--accent)]/55 text-[var(--foreground)]"
            : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/40 hover:text-[var(--foreground)]",
        className,
      )}
    >
      {icon ?? children}
    </button>
  );
}

export interface InlineAddRowProps {
  label: string;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}

export function InlineAddRow({ label, onClick, className, disabled = false }: InlineAddRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-center justify-center gap-1 rounded-[3px] border border-dashed border-[var(--tracker-profile-rule,var(--border))]/75 bg-[var(--card)]/35 px-1.5 py-0.5 font-medium text-[var(--tracker-profile-muted-text,var(--muted-foreground))] transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/10 hover:text-[var(--primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)] disabled:pointer-events-none disabled:opacity-45",
        TRACKER_TEXT_MICRO,
        className,
      )}
    >
      <Plus size="0.625rem" />
      <span>{label}</span>
    </button>
  );
}

export interface SectionHeaderProps {
  icon?: ReactNode;
  title: string;
  badge?: ReactNode;
  action?: ReactNode;
  addAction?: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
}

export function SectionHeader({
  icon,
  title,
  badge,
  action,
  addAction,
  collapsed = false,
  onToggle,
  className,
}: SectionHeaderProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onToggle) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle();
    }
  };

  return (
    <div
      role={onToggle ? "button" : undefined}
      tabIndex={onToggle ? 0 : undefined}
      aria-expanded={onToggle ? !collapsed : undefined}
      onClick={onToggle}
      onKeyDown={handleKeyDown}
      className={cn(
        "relative z-[2] flex min-h-6 items-center justify-between gap-1.5 border-b border-[var(--border)]/55 bg-[var(--card)]/50 px-1.5 py-0.5 select-none",
        onToggle &&
          "cursor-pointer transition-colors hover:bg-[var(--accent)]/24 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--primary)]",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1">
        {onToggle && (
          <span className="shrink-0 text-[var(--muted-foreground)]/80" aria-hidden="true">
            {collapsed ? <ChevronRight size="0.6875rem" /> : <ChevronDown size="0.6875rem" />}
          </span>
        )}
        {icon && (
          <span className="shrink-0 text-[var(--primary)]/85" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="truncate text-[0.625rem] font-semibold uppercase tracking-[0.06em] text-[var(--foreground)]/90">
          {title}
        </span>
        {badge !== undefined && badge !== null && (
          <span className="shrink-0 rounded-[2px] border border-[var(--border)]/55 bg-[var(--background)]/45 px-1 py-px text-[0.5625rem] font-semibold leading-none tabular-nums text-[var(--muted-foreground)]">
            {badge}
          </span>
        )}
      </div>
      {(addAction || action) && (
        <div
          className="flex shrink-0 items-center gap-0.5"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {addAction}
          {action}
        </div>
      )}
    </div>
  );
}

export function TrackerReadabilityVeil({
  className,
  strength = "soft",
}: {
  className?: string;
  strength?: "soft" | "strong";
}) {
  const top =
    strength === "strong"
      ? "var(--tracker-profile-contrast-strong-top, 38%)"
      : "var(--tracker-profile-contrast-soft-top, 24%)";
  const mid =
    strength === "strong"
      ? "var(--tracker-profile-contrast-strong-mid, 28%)"
      : "var(--tracker-profile-contrast-soft-mid, 16%)";
  const bottom =
    strength === "strong"
      ? "var(--tracker-profile-contrast-strong-bottom, 44%)"
      : "var(--tracker-profile-contrast-soft-bottom, 28%)";

  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 z-0", className)}
      style={{
        background: `linear-gradient(180deg, color-mix(in srgb, var(--background) ${top}, transparent) 0%, color-mix(in srgb, var(--background) ${mid}, transparent) 48%, color-mix(in srgb, var(--background) ${bottom}, transparent) 100%)`,
      }}
    />
  );
}

export function TrackerProfileDisplayWash({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("tracker-profile-display-wash", className)}>
      <div className="tracker-profile-display-wash-layer" />
    </div>
  );
}

export function TrackerProfileEdgeHighlight({
  className,
  strength = "soft",
}: {
  className?: string;
  strength?: "soft" | "strong";
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "tracker-profile-edge-highlight",
        strength === "strong" ? "tracker-profile-edge-highlight--strong" : "tracker-profile-edge-highlight--soft",
        className,
      )}
    >
      <div className="tracker-profile-edge-highlight-ring" />
      <div className="tracker-profile-edge-highlight-glint" />
      <div className="tracker-profile-edge-highlight-side tracker-profile-edge-highlight-side-left" />
      <div className="tracker-profile-edge-highlight-side tracker-profile-edge-highlight-side-right" />
      <div className="tracker-profile-edge-highlight-bottom" />
    </div>
  );
}

export function TrackerPortraitStageBackdrop({ media, className }: { media?: string | null; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("tracker-portrait-backdrop", className)}>
      <div className="tracker-portrait-backdrop-base" />
      <div className="tracker-portrait-backdrop-box-layer" />
      {media && (
        <img src={media} alt="" aria-hidden="true" draggable={false} className="tracker-portrait-backdrop-media" />
      )}
      <div className="tracker-portrait-backdrop-light" />
      <div className="tracker-portrait-backdrop-veil" />
      <div className="tracker-portrait-backdrop-side-mask tracker-portrait-backdrop-side-mask-left" />
      <div className="tracker-portrait-backdrop-side-mask tracker-portrait-backdrop-side-mask-right" />
      <div className="tracker-portrait-backdrop-bottom-glow" />
      <div className="tracker-portrait-backdrop-rim" />
      <div className="tracker-portrait-backdrop-bottom-rule" />
    </div>
  );
}

export function EmptySection({
  message,
  text,
  children,
  className,
}: {
  message?: string;
  text?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        TRACKER_PROFILE_EMPTY_SURFACE_CLASS,
        "px-2 py-1.5 text-center italic text-[var(--muted-foreground)]",
        TRACKER_TEXT_MICRO,
        className,
      )}
    >
      {children ?? message ?? text}
    </p>
  );
}
