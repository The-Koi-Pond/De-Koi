import { Suspense, lazy } from "react";
import { Swords } from "lucide-react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
} from "../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../shared/lib/utils";
import type { HudPosition } from "../../../../shared/stores/ui.store";
import type { TrackerRetryControls } from "./RoleplayHUDTrackerSectionLayout";
import {
  DeferredHUDPanelFallback,
  MOBILE_HUD_BTN,
  WidgetPopover,
  useWidgetPopoverController,
} from "./RoleplayHUDWidgetShell";

const CombinedPlayerPanel = lazy(() =>
  import("./RoleplayHUDPanels").then((module) => ({ default: module.CombinedPlayerPanel })),
);

interface CombinedPlayerWidgetProps extends TrackerRetryControls {
  layout?: HudPosition;
  chatId?: string;
  showPersona?: boolean;
  showCharacters?: boolean;
  showInventory?: boolean;
  showQuests?: boolean;
  showCustomTracker?: boolean;
  personaStats: CharacterStat[];
  onUpdatePersonaStats: (bars: CharacterStat[]) => void;
  personaStatus?: string;
  onUpdatePersonaStatus?: (status: string) => void;
  characters: PresentCharacter[];
  onUpdateCharacters: (chars: PresentCharacter[]) => void;
  inventory: InventoryItem[];
  onUpdateInventory: (items: InventoryItem[]) => void;
  quests: QuestProgress[];
  onUpdateQuests: (quests: QuestProgress[]) => void;
  customTrackerFields: CustomTrackerField[];
  onUpdateCustomTracker: (fields: CustomTrackerField[]) => void;
}

export function CombinedPlayerWidget({
  layout = "top",
  chatId,
  showPersona = true,
  showCharacters = true,
  showInventory = true,
  showQuests = true,
  showCustomTracker = true,
  personaStats,
  onUpdatePersonaStats,
  personaStatus = "",
  onUpdatePersonaStatus,
  characters,
  onUpdateCharacters,
  inventory,
  onUpdateInventory,
  quests,
  onUpdateQuests,
  customTrackerFields,
  onUpdateCustomTracker,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CombinedPlayerWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Player & Tracker"
        aria-label="Player & Tracker"
        aria-expanded={open}
        className={cn(MOBILE_HUD_BTN, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        <Swords size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
        <span className="hidden text-[0.6875rem] font-medium md:inline">Tracker</span>
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-80 max-h-[min(75vh,32rem)]"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading trackers…" />}>
          <CombinedPlayerPanel
            chatId={chatId}
            showPersona={showPersona}
            showCharacters={showCharacters}
            showInventory={showInventory}
            showQuests={showQuests}
            showCustomTracker={showCustomTracker}
            personaStats={personaStats}
            onUpdatePersonaStats={onUpdatePersonaStats}
            personaStatus={personaStatus}
            onUpdatePersonaStatus={onUpdatePersonaStatus}
            characters={characters}
            onUpdateCharacters={onUpdateCharacters}
            inventory={inventory}
            onUpdateInventory={onUpdateInventory}
            quests={quests}
            onUpdateQuests={onUpdateQuests}
            customTrackerFields={customTrackerFields}
            onUpdateCustomTracker={onUpdateCustomTracker}
            onClose={close}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </>
  );
}
