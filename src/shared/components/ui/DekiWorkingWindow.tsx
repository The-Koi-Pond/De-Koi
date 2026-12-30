import { X } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "../../lib/utils";

interface DekiWorkingWindowProps {
  visible: boolean;
  className?: string;
}

export function DekiWorkingWindow({ visible, className }: DekiWorkingWindowProps) {
  const [dismissed, setDismissed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (visible) {
      setDismissed(false);
      setImageFailed(false);
    }
  }, [visible]);

  if (!visible || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed bottom-4 left-1/2 z-[10000] flex w-[calc(100vw-2rem)] max-w-64 -translate-x-1/2 items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/95 px-3 py-2.5 text-xs text-[var(--card-foreground)] shadow-xl backdrop-blur-md sm:bottom-5 sm:left-auto sm:right-5 sm:w-64 sm:translate-x-0",
        className,
      )}
    >
      {!imageFailed && (
        <img
          src="/deki.svg"
          alt="Deki-senpai"
          onError={() => setImageFailed(true)}
          className="h-9 w-9 shrink-0 rounded-lg object-contain"
        />
      )}
      <span className="min-w-0 flex-1 font-medium">Deki-senpai is working...</span>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        title="Close"
        aria-label="Close"
        className="de-koi-icon-target shrink-0 rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
      >
        <X size="0.875rem" aria-hidden="true" />
      </button>
    </div>
  );
}
