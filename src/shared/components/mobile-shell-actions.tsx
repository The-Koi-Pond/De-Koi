import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import {
  isShellPanelDestination,
  SHELL_ACCENT_STYLES,
  SHELL_PANEL_ITEMS,
  type ShellNavItem,
  type ShellPanelDestination,
} from "./shell-navigation";

export { SHELL_ACCENT_STYLES };

interface TopBarActionsContextValue {
  rightSlot: ReactNode;
  setRightSlot: (slot: ReactNode) => void;
}

const TopBarActionsContext = createContext<TopBarActionsContextValue>({
  rightSlot: null,
  setRightSlot: () => {},
});

export function TopBarActionsProvider({ children }: { children: ReactNode }) {
  const [rightSlot, setRightSlot] = useState<ReactNode>(null);
  const value = useMemo(() => ({ rightSlot, setRightSlot }), [rightSlot]);

  return <TopBarActionsContext.Provider value={value}>{children}</TopBarActionsContext.Provider>;
}

export function useTopBarActions() {
  return useContext(TopBarActionsContext);
}

type MobileToolsPanelItem = ShellNavItem & {
  destination: ShellPanelDestination;
  panel: ShellPanelDestination;
};

export function createMobileToolsPanels(items: readonly ShellNavItem[]): MobileToolsPanelItem[] {
  return items.map((item) => {
    if (!isShellPanelDestination(item.destination)) {
      throw new Error(`Invalid mobile tools panel destination: ${item.destination}`);
    }
    return {
      ...item,
      destination: item.destination,
      panel: item.destination,
    };
  });
}

export const TOOLS_PANELS = createMobileToolsPanels(SHELL_PANEL_ITEMS);
