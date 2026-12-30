import { LayoutGrid, MessageCircleHeart, MessageSquare } from "lucide-react";
import type { RefObject } from "react";

import {
  isShellPanelDestination,
  isShellPanelTabOpen,
  LIBRARY_NAV_ITEMS,
  TOOLS_NAV_ITEMS,
  type ShellPanelDestination,
} from "../../shared/components/shell-navigation";
import { cn } from "../../shared/lib/utils";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";
import type { AppShellLeftSidebarPanel } from "./app-shell-left-sidebar";
import { preloadRightPanelPanel } from "./right-panel-loaders";

interface MobileTabBarProps {
  dekiOpen: boolean;
  leftSidebarPanel: AppShellLeftSidebarPanel;
  toolsSheetOpen: boolean;
  toolsSheetRef: RefObject<HTMLDivElement | null>;
  trackerPanelVisible: boolean;
  onToolsSheetOpenChange: (open: boolean | ((open: boolean) => boolean)) => void;
  onLeftSidebarPanelChange: (panel: AppShellLeftSidebarPanel) => void;
  onToggleDeki: () => void;
  onGoHome: () => void;
  onOpenDiscover: () => void;
}

const TOOL_SHEET_SECTIONS = [
  { heading: "Library", items: LIBRARY_NAV_ITEMS },
  { heading: "Tools", items: TOOLS_NAV_ITEMS },
] as const;

export function MobileTabBar({
  dekiOpen: _dekiOpen,
  leftSidebarPanel,
  toolsSheetOpen,
  toolsSheetRef,
  trackerPanelVisible,
  onToolsSheetOpenChange,
  onLeftSidebarPanelChange,
  onToggleDeki: _onToggleDeki,
  onGoHome: _onGoHome,
  onOpenDiscover,
}: MobileTabBarProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);

  if (activeChatId !== null) return null;

  const closeAll = () => {
    onToolsSheetOpenChange(false);
    onLeftSidebarPanelChange(null);
    closeRightPanel();
    closeAllDetails();
  };

  const isTools = rightPanelOpen || toolsSheetOpen;
  const isChats = leftSidebarPanel === "chats" && !rightPanelOpen && !toolsSheetOpen && !trackerPanelVisible;
  const isDeki = leftSidebarPanel === "deki" && !rightPanelOpen && !toolsSheetOpen && !trackerPanelVisible;

  const handleChatsTab = () => {
    const wasChats = leftSidebarPanel === "chats";
    closeAll();
    if (!wasChats) onLeftSidebarPanelChange("chats");
  };

  const handleDekiTab = () => {
    const wasDeki = leftSidebarPanel === "deki";
    closeAll();
    if (!wasDeki) onLeftSidebarPanelChange("deki");
  };

  const handleToolsTab = () => {
    if (rightPanelOpen) {
      closeRightPanel();
      return;
    }
    if (toolsSheetOpen) {
      onToolsSheetOpenChange(false);
      return;
    }
    onLeftSidebarPanelChange(null);
    closeAllDetails();
    onToolsSheetOpenChange(true);
  };

  const openPanel = (panel: ShellPanelDestination) => {
    const alreadyOpen = isShellPanelTabOpen(panel, rightPanel, rightPanelOpen);
    onToolsSheetOpenChange(false);
    onLeftSidebarPanelChange(null);
    closeAllDetails();
    if (alreadyOpen) closeRightPanel();
    else openRightPanel(panel);
  };

  const tabs = [
    { label: "Chats", icon: MessageSquare, active: isChats, onClick: handleChatsTab },
    { label: "Deki-senpai", icon: MessageCircleHeart, active: isDeki, onClick: handleDekiTab },
    { label: "Tools", icon: LayoutGrid, active: isTools, onClick: handleToolsTab },
  ] as const;

  return (
    <>
      {toolsSheetOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm md:hidden"
            style={{ zIndex: 65 }}
            onClick={closeAll}
          />
          <div
            ref={toolsSheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Tools panels"
            tabIndex={-1}
            className="fixed left-0 right-0 rounded-t-2xl border-t border-[var(--border)] bg-[var(--card)]/95 px-4 pt-4 shadow-2xl backdrop-blur-xl md:hidden"
            style={{
              zIndex: 70,
              bottom: "calc(3.5rem + env(safe-area-inset-bottom))",
              paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
            }}
          >
            <div className="space-y-4">
              {TOOL_SHEET_SECTIONS.map(({ heading, items }) => (
                <section key={heading} className="space-y-2">
                  <h3 className="px-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                    {heading}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const isPanel = isShellPanelDestination(item.destination);
                      const isActive = isPanel && isShellPanelTabOpen(item.destination, rightPanel, rightPanelOpen);
                      const preload = isPanel ? () => preloadRightPanelPanel(item.destination) : undefined;

                      return (
                        <button
                          key={item.destination}
                          type="button"
                          onFocus={preload}
                          onPointerEnter={preload}
                          onPointerDown={preload}
                          onClick={() => {
                            if (item.destination === "discover") {
                              closeAll();
                              onOpenDiscover();
                              return;
                            }
                            if (isShellPanelDestination(item.destination)) {
                              preloadRightPanelPanel(item.destination);
                              openPanel(item.destination);
                            }
                          }}
                          className={cn(
                            "flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors active:scale-[0.98]",
                            isActive
                              ? "border-[var(--primary)]/50 bg-[var(--primary)]/15 text-[var(--primary)]"
                              : "border-[var(--border)]/70 bg-[var(--secondary)]/60 text-[var(--foreground)] hover:border-[var(--primary)]/35 hover:text-[var(--primary)]",
                          )}
                        >
                          <Icon size="1rem" className="shrink-0" aria-hidden />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </>
      )}

      <nav
        aria-label="Main navigation"
        className="mari-mobile-tab-bar fixed bottom-0 left-0 right-0 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] items-stretch border-t border-[var(--sidebar-border)] bg-[var(--sidebar)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
        style={{ zIndex: 80, isolation: "isolate", transform: "translateZ(0)", willChange: "transform" }}
      >
        {tabs.map(({ label, icon: Icon, active, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "de-koi-body relative flex flex-1 flex-col items-center justify-center gap-0.5 font-medium transition-colors active:scale-95",
              active ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]",
            )}
          >
            {active && (
              <span
                className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-[var(--primary)]"
                aria-hidden
              />
            )}
            <Icon size="1.125rem" aria-hidden />
            <span className="leading-none">{label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}
