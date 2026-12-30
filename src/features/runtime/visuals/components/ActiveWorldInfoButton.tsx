import { Globe } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useActiveLorebookEntries } from "../../../catalog/lorebooks/index";

const WorldInfoPanel = lazy(async () => {
  const module = await import("./WorldInfoPanel");
  return { default: module.WorldInfoPanel };
});

interface ActiveWorldInfoModalProps {
  chatId: string | null | undefined;
  open: boolean;
  onClose: () => void;
}

interface ActiveWorldInfoButtonClassState {
  open: boolean;
  hasEntries: boolean;
  hasSkippedEntries: boolean;
  isLoading: boolean;
  compact: boolean;
}

interface ActiveWorldInfoButtonProps {
  chatId: string | null | undefined;
  buttonClassName?: string | ((state: ActiveWorldInfoButtonClassState) => string);
  iconSize?: number | string;
  title?: string;
}

function PanelFallback() {
  return <div className="p-4 text-center text-xs text-[var(--muted-foreground)]">Loading lorebook inspector...</div>;
}

export function ActiveWorldInfoModal({ chatId, open, onClose }: ActiveWorldInfoModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open || !chatId || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lorebook Inspector"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm max-md:pt-[max(1rem,env(safe-area-inset-top))]"
    >
      <div className="max-h-[calc(100dvh-4rem)] w-full max-w-sm overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--popover)] shadow-2xl">
        <Suspense fallback={<PanelFallback />}>
          <WorldInfoPanel chatId={chatId} isMobile onClose={onClose} />
        </Suspense>
      </div>
    </div>,
    document.body,
  );
}

export function ActiveWorldInfoButton({
  chatId,
  buttonClassName,
  iconSize = "0.875rem",
  title = "Active World Info",
}: ActiveWorldInfoButtonProps) {
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 768 : false));
  const containerRef = useRef<HTMLDivElement>(null);

  const compact = useUIStore((state) => state.centerCompact);
  const { data, isLoading } = useActiveLorebookEntries(chatId ?? null, Boolean(chatId) && open, {
    includeTestScanTrigger: true,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!open || isMobile) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, isMobile]);

  if (!chatId) {
    return null;
  }

  const hasEntries = (data?.entries?.length ?? 0) > 0;
  const hasSkippedEntries =
    (data?.budgetSkippedEntries?.length ?? 0) > 0 ||
    (data?.activationTrace?.entries?.some((entry) => entry.status === "skipped") ?? false);

  const resolvedButtonClass =
    typeof buttonClassName === "function"
      ? buttonClassName({ open, hasEntries, hasSkippedEntries, isLoading, compact })
      : (buttonClassName ??
        cn(
          "relative inline-flex items-center justify-center rounded-lg border border-transparent text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]",
          compact ? "h-7 w-7" : "h-8 w-8",
          (open || hasEntries) && "bg-[var(--accent)] text-[var(--foreground)]",
        ));

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={resolvedButtonClass}
        title={title}
        aria-label={title}
        aria-expanded={open}
      >
        <Globe size={iconSize} aria-hidden="true" />
      </button>

      {open &&
        (isMobile ? (
          <ActiveWorldInfoModal chatId={chatId} open={open} onClose={() => setOpen(false)} />
        ) : (
          <div className="absolute right-0 top-full z-50 mt-2 max-h-[60vh] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--popover)] shadow-xl">
            <Suspense fallback={<PanelFallback />}>
              <WorldInfoPanel chatId={chatId} isMobile={false} onClose={() => setOpen(false)} />
            </Suspense>
          </div>
        ))}
    </div>
  );
}
