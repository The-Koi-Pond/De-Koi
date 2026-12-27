import type { ChatSidebarRecovery, ChatSidebarRecoveryActionId } from "../chat-sidebar-recovery";

export interface ChatSidebarRecoveryViewProps {
  recovery: ChatSidebarRecovery;
  isFetching?: boolean;
  onAction: (actionId: ChatSidebarRecoveryActionId) => void;
}

export function ChatSidebarRecoveryView({ recovery, isFetching = false, onAction }: ChatSidebarRecoveryViewProps) {
  const renderActionButton = (
    action: { id: ChatSidebarRecoveryActionId; label: string },
    variant: "primary" | "secondary",
  ) => {
    const busy = action.id === "retry" && isFetching;
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() => onAction(action.id)}
        className={
          variant === "primary"
            ? "rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-wait disabled:opacity-60"
            : "rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-wait disabled:opacity-60"
        }
      >
        {busy ? "Checking..." : action.label}
      </button>
    );
  };

  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p className="text-xs font-semibold text-[var(--foreground)]">{recovery.title}</p>
      <p className="max-w-[16rem] text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
        {recovery.description}
      </p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        {renderActionButton(recovery.primaryAction, "primary")}
        {recovery.secondaryAction && renderActionButton(recovery.secondaryAction, "secondary")}
      </div>
    </div>
  );
}
