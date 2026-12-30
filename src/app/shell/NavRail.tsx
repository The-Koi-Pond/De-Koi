import {
  PondAgentsIcon,
  PondCharactersIcon,
  PondChatsIcon,
  PondConnectionsIcon,
  PondGalleryIcon,
  PondHomeIcon,
  PondLorebooksIcon,
  PondPresetsIcon,
  type PondIcon,
} from "../../shared/components/pond-icons";
import {
  isShellPanelTabOpen,
  SHELL_PANEL_ITEMS,
  type ShellPanelDestination,
} from "../../shared/components/shell-navigation";
import { cn } from "../../shared/lib/utils";
import { useAgentStore } from "../../shared/stores/agent.store";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";
import { getToggledAppShellLeftSidebarPanel, type AppShellLeftSidebarPanel } from "./app-shell-left-sidebar";
import { preloadRightPanelPanel } from "./right-panel-loaders";
import { useIsHomeSurface } from "./use-home-surface";

const RAIL_POND_ICONS: Partial<Record<ShellPanelDestination, PondIcon>> = {
  characters: PondCharactersIcon,
  lorebooks: PondLorebooksIcon,
  presets: PondPresetsIcon,
  gallery: PondGalleryIcon,
  connections: PondConnectionsIcon,
  agents: PondAgentsIcon,
};

const LIBRARY_RAIL_ITEMS = SHELL_PANEL_ITEMS.filter((item) => item.group === "library");
const TOOLS_RAIL_ITEMS = SHELL_PANEL_ITEMS.filter(
  (item) => item.group === "tools" && item.destination !== "help" && item.destination !== "settings",
);

interface NavRailProps {
  dekiOpen: boolean;
  columnPanelOpen: boolean;
  leftSidebarPanel: AppShellLeftSidebarPanel;
  onLeftSidebarPanelChange: (panel: AppShellLeftSidebarPanel) => void;
  onGoHome: () => void;
}

export function NavRail({
  dekiOpen,
  columnPanelOpen,
  leftSidebarPanel,
  onLeftSidebarPanelChange,
  onGoHome,
}: NavRailProps) {
  const theme = useUIStore((s) => s.theme);
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const failedAgentCount = useAgentStore((s) => s.failedAgentTypes.length);
  const isHomeSurface = useIsHomeSurface(dekiOpen, { panelsBesidePage: true });

  const dekiListActive = !columnPanelOpen && leftSidebarPanel === "deki";
  const chatsListActive = !columnPanelOpen && leftSidebarPanel === "chats";
  const chatsLabel = chatsListActive ? "Close chats" : "Open chats";

  const handleDekiClick = () => {
    if (columnPanelOpen) {
      closeRightPanel();
      onLeftSidebarPanelChange("deki");
      return;
    }
    onLeftSidebarPanelChange(getToggledAppShellLeftSidebarPanel(leftSidebarPanel, "deki"));
  };

  const handleHomeClick = () => {
    setActiveChatId(null);
    closeAllDetails();
    onGoHome();
  };

  const handleChatsClick = () => {
    if (columnPanelOpen) {
      closeRightPanel();
      onLeftSidebarPanelChange("chats");
      return;
    }
    onLeftSidebarPanelChange(getToggledAppShellLeftSidebarPanel(leftSidebarPanel, "chats"));
  };

  const renderPanelButton = (item: (typeof SHELL_PANEL_ITEMS)[number]) => {
    const PondIconComponent = RAIL_POND_ICONS[item.destination];
    const FallbackIcon = item.icon;
    const isActive = isShellPanelTabOpen(item.destination, rightPanel, rightPanelOpen);
    const showFailedAgents = item.destination === "agents" && failedAgentCount > 0;
    const label = showFailedAgents ? `${item.label} (${failedAgentCount} failed)` : item.label;
    const preload = () => preloadRightPanelPanel(item.destination);

    return (
      <button
        key={item.destination}
        type="button"
        onFocus={preload}
        onPointerEnter={preload}
        onMouseDown={preload}
        onClick={() => {
          preload();
          if (isActive) {
            closeRightPanel();
          } else {
            openRightPanel(item.destination);
          }
        }}
        aria-label={label}
        title={label}
        aria-pressed={isActive}
        className={cn("pond-rail-button", isActive && "pond-rail-button-active")}
      >
        {PondIconComponent ? (
          <PondIconComponent size="1.25rem" aria-hidden />
        ) : (
          <FallbackIcon size="1.125rem" aria-hidden />
        )}
        {showFailedAgents && <span className="pond-rail-badge" aria-hidden="true" />}
      </button>
    );
  };

  return (
    <nav className="pond-rail" aria-label="Main navigation" data-component="NavRail" data-tour="panel-buttons">
      <button
        type="button"
        onClick={handleDekiClick}
        aria-label="Deki-senpai"
        title="Deki-senpai"
        aria-pressed={dekiListActive}
        className={cn("pond-rail-deki", dekiListActive && "pond-rail-button-active")}
      >
        <img src={theme === "light" ? "/de-koi-logo.svg" : "/de-koi-logo-dark.svg"} alt="" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={handleHomeClick}
        aria-label="Home"
        title="Home"
        aria-current={isHomeSurface ? "page" : undefined}
        className={cn("pond-rail-button", isHomeSurface && "pond-rail-button-active")}
      >
        <PondHomeIcon size="1.25rem" aria-hidden />
      </button>

      <button
        type="button"
        data-tour="sidebar-toggle"
        onClick={handleChatsClick}
        aria-label={chatsLabel}
        title={chatsLabel}
        aria-pressed={chatsListActive}
        className={cn("pond-rail-button", chatsListActive && "pond-rail-button-active")}
      >
        <PondChatsIcon size="1.25rem" aria-hidden />
      </button>

      <span className="pond-rail-divider" aria-hidden="true" />

      {LIBRARY_RAIL_ITEMS.map(renderPanelButton)}

      <span className="pond-rail-divider" aria-hidden="true" />

      {TOOLS_RAIL_ITEMS.map(renderPanelButton)}
    </nav>
  );
}
