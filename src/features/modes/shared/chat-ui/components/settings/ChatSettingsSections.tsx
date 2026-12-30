import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { HelpTooltip } from "../../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../../shared/lib/utils";

interface ChatSettingsSectionHeaderProps {
  label: string;
  icon: ReactNode;
  count?: number;
  help?: string;
  expanded: boolean;
  onToggle: () => void;
}

export function ChatSettingsSectionHeader({
  label,
  icon,
  count,
  help,
  expanded,
  onToggle,
}: ChatSettingsSectionHeaderProps) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex min-h-11 flex-1 items-center gap-2 text-left text-xs font-semibold text-[var(--foreground)] transition-colors hover:text-[var(--primary)]"
      >
        <span className="shrink-0 text-[var(--muted-foreground)]">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined && count > 0 && (
          <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium tabular-nums text-[var(--muted-foreground)]">
            {count}
          </span>
        )}
        <ChevronDown
          size="0.875rem"
          className={cn(
            "shrink-0 text-[var(--muted-foreground)] transition-transform duration-150",
            expanded && "rotate-180",
          )}
        />
      </button>
      {help && <HelpTooltip text={help} side="left" />}
    </div>
  );
}

interface ChatSettingsSectionProps {
  id?: string;
  label: string;
  icon: ReactNode;
  count?: number;
  help?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function ChatSettingsSection({
  id,
  label,
  icon,
  count,
  help,
  defaultOpen = false,
  children,
}: ChatSettingsSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div id={id} className={cn("border-b border-[var(--border)] px-4 py-1", id && "scroll-mt-3")}>
      <ChatSettingsSectionHeader
        label={label}
        icon={icon}
        count={count}
        help={help}
        expanded={open}
        onToggle={() => setOpen((current) => !current)}
      />
      {open && <div className="pb-3 pt-1">{children}</div>}
    </div>
  );
}

interface AgentCategorySectionProps {
  label: string;
  icon: ReactNode;
  description: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function AgentCategorySection({
  label,
  icon,
  description,
  count,
  defaultOpen = false,
  children,
}: AgentCategorySectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 px-3 py-2.5 text-left transition-colors hover:bg-[var(--accent)]/60"
      >
        <span className="mt-0.5 shrink-0 text-[var(--primary)]">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-[var(--foreground)]">{label}</span>
            {count !== undefined && count > 0 && (
              <span className="rounded-full bg-[var(--primary)]/15 px-1.5 py-0.5 text-[0.625rem] font-semibold tabular-nums text-[var(--primary)]">
                {count}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[0.625rem] leading-snug text-[var(--muted-foreground)]">{description}</p>
        </div>
        <ChevronDown
          size="0.8125rem"
          className={cn(
            "mt-0.5 shrink-0 text-[var(--muted-foreground)] transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>
      {open && <div className="border-t border-[var(--border)]/60 p-2.5">{children}</div>}
    </div>
  );
}

interface PickerDropdownProps {
  search: string;
  onSearchChange: (value: string) => void;
  onClose: () => void;
  placeholder?: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function PickerDropdown({
  search,
  onSearchChange,
  onClose,
  placeholder = "Search...",
  footer,
  children,
}: PickerDropdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [onClose]);

  return (
    <div
      ref={containerRef}
      className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-lg"
    >
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2.5 py-1.5">
        <Search size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
        <input
          type="text"
          autoFocus
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--muted-foreground)]/60"
        />
        <button
          type="button"
          onClick={() => {
            if (search) onSearchChange("");
            else onClose();
          }}
          aria-label={search ? "Clear search" : "Close picker"}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <X size="0.75rem" />
        </button>
      </div>
      <div className="max-h-48 overflow-y-auto py-1">{children}</div>
      {footer}
    </div>
  );
}

interface SpriteRangeSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}

export function SpriteRangeSlider({ label, value, min, max, step = 1, suffix = "", onChange }: SpriteRangeSliderProps) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.625rem] text-[var(--muted-foreground)]">{label}</span>
        <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[0.625rem] font-medium tabular-nums text-[var(--foreground)] ring-1 ring-[var(--border)]">
          {value}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-[var(--primary)]"
      />
    </label>
  );
}
