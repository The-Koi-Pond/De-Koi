import { Home, Maximize2, Minus, Square, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { toast } from "sonner";

import {
  getDesktopWindowVisualState,
  hasDesktopWindowControls,
  minimizeDesktopWindow,
  onDesktopWindowVisualStateChanged,
  startDesktopWindowDrag,
  toggleDesktopWindowFullscreen,
  toggleDesktopWindowMaximize,
  type DesktopWindowVisualState,
} from "../../shared/api/window-controls-api";
import { requestGuardedAppClose } from "../../shared/lib/app-close-guard";
import { toUserMessage } from "../../shared/lib/error-message";
import { cn } from "../../shared/lib/utils";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";
import type { AppShellLeftSidebarPanel } from "./app-shell-left-sidebar";
import { ChatTitleControls } from "./ChatTitleControls";
import { PanelNavButtons } from "./PanelNavButtons";
import { useIsHomeSurface } from "./use-home-surface";

type DesktopPlatform = "darwin" | "windows" | "linux";
type WindowAction = "close" | "minimize" | "maximize" | "fullscreen";

const DEFAULT_WINDOW_STATE: DesktopWindowVisualState = {
  fullscreen: false,
  maximized: false,
};

function detectDesktopPlatform(): DesktopPlatform {
  if (typeof navigator === "undefined") return "windows";
  const descriptor = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`.toLowerCase();
  if (descriptor.includes("mac") || descriptor.includes("mac os")) return "darwin";
  if (descriptor.includes("linux") || descriptor.includes("x11")) return "linux";
  return "windows";
}

function stopChromeEvent(event: ReactMouseEvent<HTMLElement>) {
  event.stopPropagation();
}

function getWindowActionLabel(action: WindowAction, state: DesktopWindowVisualState): string {
  switch (action) {
    case "fullscreen":
      return state.fullscreen ? "Exit Full Screen" : "Enter Full Screen";
    case "maximize":
      return state.maximized ? "Restore" : "Maximize";
    case "minimize":
      return "Minimize";
    case "close":
      return "Close";
  }
}

interface WindowTitleBarProps {
  dekiOpen?: boolean;
  onOpenDeki?: () => void;
  onGoHome?: () => void;
  leftSidebarPanel?: AppShellLeftSidebarPanel;
  onLeftSidebarPanelChange?: (panel: AppShellLeftSidebarPanel) => void;
  titlebarAccessory?: ReactNode;
  navInRail?: boolean;
}

export function WindowTitleBar({
  dekiOpen = false,
  onOpenDeki,
  onGoHome,
  leftSidebarPanel = "chats",
  onLeftSidebarPanelChange,
  titlebarAccessory,
  navInRail = false,
}: WindowTitleBarProps) {
  const platform = useMemo(() => detectDesktopPlatform(), []);
  const hasWindowControls = useMemo(() => hasDesktopWindowControls(), []);
  const [windowVisualState, setWindowVisualState] = useState<DesktopWindowVisualState>(DEFAULT_WINDOW_STATE);

  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const isHomeSurface = useIsHomeSurface(dekiOpen);

  useEffect(() => {
    if (!hasWindowControls) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const refreshVisualState = () => {
      void getDesktopWindowVisualState()
        .then((nextState) => {
          if (!cancelled) setWindowVisualState(nextState);
        })
        .catch(() => {
          if (!cancelled) setWindowVisualState(DEFAULT_WINDOW_STATE);
        });
    };

    refreshVisualState();
    void onDesktopWindowVisualStateChanged(refreshVisualState)
      .then((cleanup) => {
        if (cancelled) {
          cleanup();
          return;
        }
        unlisten = cleanup;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [hasWindowControls]);

  const runWindowAction = useCallback(async (action: WindowAction) => {
    try {
      switch (action) {
        case "minimize":
          await minimizeDesktopWindow();
          break;
        case "maximize":
          setWindowVisualState(await toggleDesktopWindowMaximize());
          break;
        case "fullscreen":
          setWindowVisualState(await toggleDesktopWindowFullscreen());
          break;
        case "close":
          await requestGuardedAppClose();
          break;
      }
    } catch (error) {
      void getDesktopWindowVisualState()
        .then(setWindowVisualState)
        .catch(() => {});
      toast.error(toUserMessage(error, { fallback: "That window action didn't work. Try again." }));
    }
  }, []);

  const handleDragMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (
        event.currentTarget.classList.contains("mari-window-titlebar") &&
        (event.target as Element | null)?.closest(".mari-title-drag-region")
      ) {
        return;
      }
      if (hasWindowControls && event.button === 0 && event.detail <= 1) {
        void startDesktopWindowDrag().catch(() => {});
      }
    },
    [hasWindowControls],
  );

  const handleDragDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (
        event.currentTarget.classList.contains("mari-window-titlebar") &&
        (event.target as Element | null)?.closest(".mari-title-drag-region")
      ) {
        return;
      }
      if (hasWindowControls) {
        void runWindowAction("maximize");
      }
    },
    [hasWindowControls, runWindowAction],
  );

  const goHome = useCallback(() => {
    setActiveChatId(null);
    closeAllDetails();
    closeRightPanel();
    onGoHome?.();
  }, [closeAllDetails, closeRightPanel, onGoHome, setActiveChatId]);

  if (navInRail && !hasWindowControls && !titlebarAccessory) {
    return null;
  }

  const controlActions: readonly WindowAction[] =
    platform === "darwin" ? ["close", "minimize", "fullscreen"] : ["minimize", "maximize", "close"];

  const windowControls = hasWindowControls ? (
    <div
      className={cn(
        "mari-window-controls flex h-full shrink-0 items-center",
        platform === "darwin" ? "order-first gap-2 pl-2 pr-3" : "order-last gap-1 pl-3 pr-2",
      )}
      aria-label="Window controls"
      onMouseDown={stopChromeEvent}
      onDoubleClick={stopChromeEvent}
    >
      {controlActions.map((action) => {
        const label = getWindowActionLabel(action, windowVisualState);
        const expanded = action === "fullscreen" ? windowVisualState.fullscreen : windowVisualState.maximized;
        const iconSize = platform === "darwin" ? "0.625rem" : "0.875rem";
        const variantClass = `mari-window-control-${action === "fullscreen" ? "maximize" : action}`;

        return (
          <button
            key={action}
            type="button"
            onClick={() => void runWindowAction(action)}
            aria-label={`${label} window`}
            title={label}
            className={cn("mari-window-control", variantClass, platform === "darwin" && "mari-window-control-mac")}
          >
            {action === "minimize" ? (
              <Minus size={iconSize} aria-hidden />
            ) : action === "close" ? (
              <X size={iconSize} aria-hidden />
            ) : expanded ? (
              <Square size={iconSize} aria-hidden />
            ) : (
              <Maximize2 size={iconSize} aria-hidden />
            )}
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <header
      data-component="WindowTitleBar"
      className={cn(
        "mari-window-titlebar relative z-40 flex shrink-0 items-center overflow-visible",
        navInRail && "mari-window-titlebar-slim",
      )}
      onMouseDown={handleDragMouseDown}
      onDoubleClick={handleDragDoubleClick}
    >
      {platform === "darwin" && windowControls}
      {!navInRail && (
        <ChatTitleControls
          className="pl-2.5 pr-0"
          dekiOpen={dekiOpen}
          leftSidebarPanel={leftSidebarPanel}
          onLeftSidebarPanelChange={onLeftSidebarPanelChange}
          onOpenDeki={onOpenDeki}
          onGoHome={onGoHome}
          hideHome
        />
      )}
      <div className="mari-titlebar-content flex h-full min-w-0 flex-1 items-center">
        <div
          className="mari-title-drag-region flex h-full min-w-0 flex-1 items-center justify-start pl-0.5 pr-3"
          onMouseDown={handleDragMouseDown}
          onDoubleClick={handleDragDoubleClick}
        >
          {!navInRail && (
            <button
              type="button"
              onClick={goHome}
              onMouseDown={stopChromeEvent}
              onDoubleClick={stopChromeEvent}
              aria-label="Home"
              title="Home"
              aria-current={isHomeSurface ? "page" : undefined}
              className={cn(
                "mari-titlebar-action mari-title-home-button de-koi-icon-target relative rounded-md transition-colors duration-100 active:scale-[0.96]",
                isHomeSurface
                  ? "mari-titlebar-action-active text-[color-mix(in_srgb,var(--primary)_54%,var(--muted-foreground))]"
                  : "text-[var(--muted-foreground)] hover:text-[var(--primary)]",
              )}
            >
              <Home className="mari-title-icon" size="0.95rem" aria-hidden />
              {isHomeSurface && (
                <span className="absolute -bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full bg-gradient-to-r from-teal-500 to-cyan-500" />
              )}
            </button>
          )}
          {titlebarAccessory ? <div className="ml-2 hidden min-w-0 md:flex">{titlebarAccessory}</div> : null}
        </div>
        {!navInRail && (
          <div
            className="mari-window-actions flex h-full shrink-0 items-center gap-2"
            onMouseDown={stopChromeEvent}
            onDoubleClick={stopChromeEvent}
          >
            <PanelNavButtons />
            <span className="mari-window-actions-divider" aria-hidden />
          </div>
        )}
      </div>
      {platform !== "darwin" && windowControls}
    </header>
  );
}
