import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Hourglass, MoreHorizontal, PenLine, ScrollText, Sparkles } from "lucide-react";
import { useIsMobile } from "../../../../../shared/hooks/use-is-mobile";
import { cn } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { ContinuityDirectorReviewBadge, continuityDirectorReviewLabel } from "../ContinuityDirectorReviewBadge";

const SummaryPopover = lazy(async () => {
  const module = await import("../../../shared/chat-ui/index");
  return { default: module.SummaryPopover };
});

const AuthorNotesPanel = lazy(async () => {
  const module = await import("../ChatRoleplayPanels");
  return { default: module.AuthorNotesPanel };
});

export const RP_TOOLBAR_BUTTON_CLASS =
  "relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)]/80 text-[var(--foreground)]/80 backdrop-blur-md transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)] dark:border-white/10 dark:bg-black/45 dark:text-white/75 dark:hover:bg-black/65 dark:hover:text-white";

export const RP_TOOLBAR_BUTTON_ACTIVE_CLASS =
  "border-[var(--primary)]/50 bg-[var(--primary)]/15 text-[var(--primary)] dark:border-[var(--primary)]/50 dark:bg-[var(--primary)]/20 dark:text-[var(--primary)]";

export function readRoleplayCampaignName(chatMeta: Record<string, unknown>): string | null {
  const raw = chatMeta.roleplayCampaign;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const campaign = raw as Record<string, unknown>;
  const plan =
    campaign.plan && typeof campaign.plan === "object" && !Array.isArray(campaign.plan)
      ? (campaign.plan as Record<string, unknown>)
      : null;
  const title = typeof plan?.title === "string" ? plan.title.trim() : "";
  return title || "Campaign";
}

export function RpToolbarButton({
  onClick,
  title,
  ariaLabel,
  active = false,
  badge,
  className,
  children,
}: {
  onClick: () => void;
  title: string;
  ariaLabel?: string;
  active?: boolean;
  badge?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      className={cn(RP_TOOLBAR_BUTTON_CLASS, active && RP_TOOLBAR_BUTTON_ACTIVE_CLASS, className)}
    >
      {children}
      {badge}
    </button>
  );
}

export function ContinuityDirectorReviewEntryPoint({
  count,
  onOpen,
  variant,
}: {
  count: number;
  onOpen: () => void;
  variant: "desktop" | "mobile";
}) {
  const title = "Continuity Director";
  const ariaLabel = count > 0 ? `Continuity Director, ${continuityDirectorReviewLabel(count)}` : title;

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={ariaLabel}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-teal-500/20 to-emerald-500/20 text-teal-400 ring-1 ring-teal-500/25">
          <Sparkles size="0.875rem" aria-hidden="true" />
        </span>
        <span>{title}</span>
        <ContinuityDirectorReviewBadge count={count} decorative />
      </button>
    );
  }

  return (
    <RpToolbarButton
      onClick={onOpen}
      title={title}
      ariaLabel={ariaLabel}
      badge={<ContinuityDirectorReviewBadge count={count} compact decorative />}
    >
      <Sparkles size="0.875rem" aria-hidden="true" />
    </RpToolbarButton>
  );
}

export function WorldTickEntryPoint({ onOpen, variant }: { onOpen: () => void; variant: "desktop" | "mobile" }) {
  const label = "Let time pass";

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-lime-500/20 to-green-500/20 text-lime-400 ring-1 ring-lime-500/25">
          <Hourglass size="0.875rem" aria-hidden="true" />
        </span>
        <span>{label}</span>
      </button>
    );
  }

  return (
    <RpToolbarButton onClick={onOpen} title={label}>
      <Hourglass size="0.875rem" aria-hidden="true" />
    </RpToolbarButton>
  );
}

export function CampaignChip({ title, onOpen }: { title: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      className="flex max-w-[11rem] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)]/85 px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] backdrop-blur-md transition-colors hover:bg-[var(--card)] dark:border-white/15 dark:bg-black/50 dark:hover:bg-black/70"
    >
      <ScrollText size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
      <span className="truncate">{title}</span>
    </button>
  );
}

export function ToolbarMenu({
  compact,
  mobilePortal = true,
  children,
}: {
  compact: boolean;
  mobilePortal?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; right: number }>({ top: 0, right: 12 });
  const mobileChatToolsOpen = useUIStore((state) => state.mobileChatToolsOpen);
  const setMobileChatToolsOpen = useUIStore((state) => state.setMobileChatToolsOpen);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    setPosition({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!mobilePortal || !mobileChatToolsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileChatToolsOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileChatToolsOpen, mobilePortal, setMobileChatToolsOpen]);

  return (
    <>
      {!compact ? (
        <div className="flex items-center gap-1.5 max-md:hidden">{children}</div>
      ) : (
        <div className="relative max-md:hidden">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setOpen((value) => !value)}
            title="More options"
            aria-label="More options"
            aria-expanded={open}
            className={cn(RP_TOOLBAR_BUTTON_CLASS, open && RP_TOOLBAR_BUTTON_ACTIVE_CLASS)}
          >
            <MoreHorizontal size="0.875rem" aria-hidden="true" />
          </button>
          {open &&
            createPortal(
              <div
                ref={popoverRef}
                style={{ top: position.top, right: position.right }}
                className="fixed z-[9990] flex flex-col gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/95 p-2 shadow-2xl backdrop-blur-md"
              >
                {children}
              </div>,
              document.body,
            )}
        </div>
      )}

      {mobilePortal &&
        mobileChatToolsOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9990] flex items-end justify-center bg-black/50 p-3 md:hidden"
            onClick={() => setMobileChatToolsOpen(false)}
          >
            <div
              className="flex w-full max-w-md flex-wrap items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              {children}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function MobileRoleplaySummaryOverlay({
  open,
  chatId,
  summary,
  contextSize,
  totalMessageCount,
  onContextSizeChange,
  onClose,
}: {
  open: boolean;
  chatId: string;
  summary: string | null;
  contextSize: number;
  totalMessageCount: number;
  onContextSizeChange: (size: number) => void;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  if (!isMobile || !open) return null;
  return (
    <Suspense fallback={null}>
      <SummaryPopover
        chatId={chatId}
        summary={summary}
        contextSize={contextSize}
        totalMessageCount={totalMessageCount}
        onContextSizeChange={onContextSizeChange}
        onClose={onClose}
      />
    </Suspense>
  );
}

export function MobileRoleplayAuthorNotesOverlay({
  open,
  chatId,
  chatMeta,
  onClose,
}: {
  open: boolean;
  chatId: string;
  chatMeta: Record<string, unknown>;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  useEffect(() => {
    if (!isMobile || !open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMobile, onClose, open]);

  if (!isMobile || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <Suspense fallback={null}>
          <AuthorNotesPanel chatId={chatId} chatMeta={chatMeta} isMobile onClose={onClose} />
        </Suspense>
      </div>
    </div>,
    document.body,
  );
}

function useControllableOpen(controlledOpen: boolean | undefined, onOpenChange?: (open: boolean) => void) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (isControlled) onOpenChange?.(next);
      else setInternalOpen(next);
    },
    [isControlled, onOpenChange],
  );
  return [open, setOpen] as const;
}

export function SummaryButton({
  chatId,
  summary,
  contextSize,
  totalMessageCount,
  onContextSizeChange,
  open: controlledOpen,
  onOpenChange,
}: {
  chatId: string;
  summary: string | null;
  contextSize: number;
  totalMessageCount: number;
  onContextSizeChange: (size: number) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useControllableOpen(controlledOpen, onOpenChange);

  return (
    <div className="relative">
      <RpToolbarButton
        onClick={() => setOpen(!open)}
        title="Chat Summary"
        ariaLabel="Chat Summary"
        active={open || Boolean(summary?.trim())}
      >
        <ScrollText size="0.875rem" aria-hidden="true" />
      </RpToolbarButton>
      {open && !isMobile && (
        <Suspense fallback={null}>
          <SummaryPopover
            chatId={chatId}
            summary={summary}
            contextSize={contextSize}
            totalMessageCount={totalMessageCount}
            onContextSizeChange={onContextSizeChange}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export function AuthorNotesButton({
  chatId,
  chatMeta,
  open: controlledOpen,
  onOpenChange,
}: {
  chatId: string;
  chatMeta: Record<string, unknown>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useControllableOpen(controlledOpen, onOpenChange);
  const containerRef = useRef<HTMLDivElement>(null);
  const hasNotes = typeof chatMeta.authorNotes === "string" && chatMeta.authorNotes.trim().length > 0;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    if (isMobile) {
      return () => document.removeEventListener("keydown", onKeyDown);
    }
    const onMouseDown = (event: MouseEvent) => {
      if (containerRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [isMobile, open, setOpen]);

  return (
    <div ref={containerRef} className="relative">
      <RpToolbarButton
        onClick={() => setOpen(!open)}
        title="Author's Notes"
        ariaLabel="Author's Notes"
        active={open || hasNotes}
      >
        <PenLine size="0.875rem" aria-hidden="true" />
      </RpToolbarButton>
      {open && !isMobile && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-2xl">
          <Suspense fallback={null}>
            <AuthorNotesPanel chatId={chatId} chatMeta={chatMeta} isMobile={false} onClose={() => setOpen(false)} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
