import { Feather, MessageCircle, Orbit, Wand2 } from "lucide-react";

import { ModeIcon } from "../../../../shared/components/ModeIcon";
import { ContextMenu, type ContextMenuItem } from "../../../../shared/components/ui/ContextMenu";

export type CharacterQuickStartContextMenuState = {
  x: number;
  y: number;
  charId: string;
  charName: string;
  firstMes?: string;
  altGreetings?: string[];
};

interface CharacterQuickStartContextMenuProps {
  menu: CharacterQuickStartContextMenuState;
  pendingStartCharacterId: string | null;
  onClose: () => void;
  onStartRoleplay: (menu: CharacterQuickStartContextMenuState) => void;
  onStartConversation: (menu: CharacterQuickStartContextMenuState) => void;
  onStartFanfic: (menu: CharacterQuickStartContextMenuState) => void;
  onStartTrance: (menu: CharacterQuickStartContextMenuState) => void;
}

export function CharacterQuickStartContextMenu({
  menu,
  pendingStartCharacterId,
  onClose,
  onStartRoleplay,
  onStartConversation,
  onStartFanfic,
  onStartTrance,
}: CharacterQuickStartContextMenuProps) {
  const items: ContextMenuItem[] = [
    {
      label: "Quick Start Conversation",
      icon: (
        <ModeIcon
          mode="conversation"
          size="0.75rem"
          className="block"
          fallback={<MessageCircle size="0.75rem" aria-hidden="true" />}
        />
      ),
      onSelect: () => onStartConversation(menu),
    },
    {
      label: "Quick Start Roleplay",
      icon: (
        <ModeIcon
          mode="roleplay"
          size="0.75rem"
          className="block"
          fallback={<Wand2 size="0.75rem" aria-hidden="true" />}
        />
      ),
      disabled: pendingStartCharacterId === menu.charId,
      onSelect: () => onStartRoleplay(menu),
    },
    {
      label: "Quick Start Fanfic",
      icon: (
        <ModeIcon
          mode="fanfic"
          size="0.75rem"
          className="block"
          fallback={<Feather size="0.75rem" aria-hidden="true" />}
        />
      ),
      onSelect: () => onStartFanfic(menu),
    },
    {
      label: "Quick Start Script",
      icon: (
        <ModeIcon
          mode="trance"
          size="0.75rem"
          className="block"
          fallback={<Orbit size="0.75rem" aria-hidden="true" />}
        />
      ),
      onSelect: () => onStartTrance(menu),
    },
  ];

  return <ContextMenu x={menu.x} y={menu.y} items={items} onClose={onClose} />;
}
