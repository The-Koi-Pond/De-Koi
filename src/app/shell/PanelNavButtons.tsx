import { Fragment } from "react";

import { isShellPanelTabOpen, SHELL_ACCENT_STYLES, SHELL_PANEL_ITEMS } from "../../shared/components/shell-navigation";
import { cn } from "../../shared/lib/utils";
import { useAgentStore } from "../../shared/stores/agent.store";
import { useUIStore } from "../../shared/stores/ui.store";
import { preloadRightPanelPanel } from "./right-panel-loaders";

interface PanelNavButtonsProps {
  className?: string;
}

export function PanelNavButtons({ className }: PanelNavButtonsProps) {
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const failedAgentCount = useAgentStore((s) => s.failedAgentTypes.length);

  return (
    <nav
      data-tour="panel-buttons"
      aria-label="Panel navigation"
      className={cn("mari-panel-nav hidden md:flex items-center gap-0.5", className)}
    >
      {SHELL_PANEL_ITEMS.map((item, index) => {
        const previous = index > 0 ? SHELL_PANEL_ITEMS[index - 1] : null;
        const showDivider = previous !== null && previous.group !== item.group;
        const Icon = item.icon;
        const accent = SHELL_ACCENT_STYLES[item.accentRole];
        const isActive = isShellPanelTabOpen(item.destination, rightPanel, rightPanelOpen);
        const showFailedAgents = item.destination === "agents" && failedAgentCount > 0;
        const label = showFailedAgents ? `${item.label} (${failedAgentCount} failed)` : item.label;
        const preload = () => preloadRightPanelPanel(item.destination);

        return (
          <Fragment key={item.destination}>
            {showDivider && <span className="mari-panel-nav-divider" aria-hidden />}
            <button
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
              className={cn(
                "mari-titlebar-action de-koi-icon-target relative rounded-md transition-colors duration-100 active:scale-[0.96]",
                isActive
                  ? cn("mari-titlebar-action-active", accent.text)
                  : cn("text-[var(--muted-foreground)]", accent.hoverText),
              )}
            >
              <Icon size="0.95rem" aria-hidden />
              {showFailedAgents && (
                <span
                  className="pointer-events-none absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-[var(--sidebar)]"
                  aria-hidden
                />
              )}
              {isActive && (
                <span
                  className={cn(
                    "absolute -bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full",
                    accent.indicator,
                  )}
                  aria-hidden
                />
              )}
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}
