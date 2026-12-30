import { Home, MessageCircleHeart, PanelLeft } from "lucide-react";
import type { MouseEvent as ReactMouseEvent } from "react";

import { cn } from "../../shared/lib/utils";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";
import { getToggledAppShellLeftSidebarPanel, type AppShellLeftSidebarPanel } from "./app-shell-left-sidebar";

interface ChatTitleControlsProps {
  dekiOpen?: boolean;
  leftSidebarPanel?: AppShellLeftSidebarPanel;
  onLeftSidebarPanelChange?: (panel: AppShellLeftSidebarPanel) => void;
  onOpenDeki?: () => void;
  onGoHome?: () => void;
  className?: string;
  hideDekiOnNarrow?: boolean;
  hideHome?: boolean;
  hideDeki?: boolean;
  showDivider?: boolean;
}

function stopChromePropagation(event: ReactMouseEvent<HTMLElement>) {
  event.stopPropagation();
}

export function ChatTitleControls({
  dekiOpen: _dekiOpen = false,
  leftSidebarPanel = "chats",
  onLeftSidebarPanelChange,
  onOpenDeki,
  onGoHome,
  className,
  hideDekiOnNarrow = false,
  hideHome = false,
  hideDeki = false,
  showDivider = true,
}: ChatTitleControlsProps) {
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);

  const chatsOpen = leftSidebarPanel === "chats";
  const dekiSidebarOpen = leftSidebarPanel === "deki";
  const chatsLabel = chatsOpen ? "Close chats" : "Open chats";

  const handleToggleChats = () => {
    if (onLeftSidebarPanelChange) {
      onLeftSidebarPanelChange(getToggledAppShellLeftSidebarPanel(leftSidebarPanel, "chats"));
      return;
    }
    toggleSidebar();
  };

  const handleGoHome = () => {
    setActiveChatId(null);
    closeAllDetails();
    onGoHome?.();
  };

  const handleToggleDeki = () => {
    if (onLeftSidebarPanelChange) {
      onLeftSidebarPanelChange(getToggledAppShellLeftSidebarPanel(leftSidebarPanel, "deki"));
      return;
    }
    onOpenDeki?.();
  };

  return (
    <div
      className={cn("mari-chat-title-controls flex h-full shrink-0 items-center gap-0.5", className)}
      onMouseDown={stopChromePropagation}
      onDoubleClick={stopChromePropagation}
    >
      <button
        type="button"
        data-tour="sidebar-toggle"
        onClick={handleToggleChats}
        aria-label={chatsLabel}
        title={chatsLabel}
        aria-pressed={chatsOpen}
        className={cn(
          "mari-titlebar-action de-koi-icon-target relative rounded-md transition-colors duration-100 active:scale-[0.96]",
          chatsOpen
            ? "mari-titlebar-action-active text-[var(--primary)]"
            : "text-[var(--muted-foreground)] hover:text-[var(--primary)]",
        )}
      >
        <PanelLeft size="0.95rem" aria-hidden />
        {chatsOpen && (
          <span
            className="absolute -bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full bg-[var(--primary)]"
            aria-hidden
          />
        )}
      </button>

      {!hideHome && (
        <button
          type="button"
          onClick={handleGoHome}
          aria-label="Home"
          title="Home"
          className="mari-titlebar-action de-koi-icon-target relative rounded-md text-[var(--muted-foreground)] transition-colors duration-100 hover:text-[var(--primary)] active:scale-[0.96]"
        >
          <Home size="0.95rem" aria-hidden />
        </button>
      )}

      {!hideDeki && (
        <button
          type="button"
          onClick={handleToggleDeki}
          aria-label="Deki-senpai"
          title="Deki-senpai"
          aria-pressed={dekiSidebarOpen}
          className={cn(
            "mari-titlebar-action de-koi-icon-target relative rounded-md transition-colors duration-100 active:scale-[0.96]",
            hideDekiOnNarrow && "hidden sm:inline-flex",
            dekiSidebarOpen
              ? "mari-titlebar-action-active text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--primary)]",
          )}
        >
          <MessageCircleHeart size="0.95rem" aria-hidden />
          {dekiSidebarOpen && (
            <span
              className="absolute -bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full bg-[var(--primary)]"
              aria-hidden
            />
          )}
        </button>
      )}

      {showDivider && <span className="mari-chat-title-divider" aria-hidden />}
    </div>
  );
}
