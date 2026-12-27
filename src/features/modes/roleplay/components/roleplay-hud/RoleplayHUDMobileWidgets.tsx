import { RefreshCw } from "lucide-react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
} from "../../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../../shared/lib/utils";
import type { HudPosition, TrackerTemperatureUnit } from "../../../../../shared/stores/ui.store";
import { CombinedPlayerWidget } from "../RoleplayHUDPlayerWidget";
import { MOBILE_HUD_BTN } from "../RoleplayHUDWidgetShell";
import { CombinedWorldWidget } from "../hud-world/index";

interface RoleplayHUDMobileWidgetsProps {
  layout: HudPosition;
  mobileCompact?: boolean;
  showWorldTracker: boolean;
  showPersonaTracker: boolean;
  showCharactersTracker: boolean;
  showInventoryTracker: boolean;
  showQuestsTracker: boolean;
  showCustomTracker: boolean;
  hasPlayerTrackerSections: boolean;
  worldFields: {
    location: string;
    date: string;
    time: string;
    weather: string;
    temperature: string;
  };
  trackerTemperatureUnit: TrackerTemperatureUnit;
  personaStats: CharacterStat[];
  personaStatus: string;
  presentCharacters: PresentCharacter[];
  inventory: InventoryItem[];
  quests: QuestProgress[];
  customTrackerFields: CustomTrackerField[];
  onSaveLocation: (value: string) => void;
  onSaveDate: (value: string) => void;
  onSaveTime: (value: string) => void;
  onSaveWeather: (value: string) => void;
  onSaveTemperature: (value: string) => void;
  onUpdatePersonaStats: (bars: CharacterStat[]) => void;
  onUpdatePersonaStatus: (status: string) => void;
  onUpdatePresentCharacters: (chars: PresentCharacter[]) => void;
  onUpdateInventory: (items: InventoryItem[]) => void;
  onUpdateQuests: (quests: QuestProgress[]) => void;
  onUpdateCustomTrackerFields: (fields: CustomTrackerField[]) => void;
  manualTrackers?: boolean;
  onRetriggerTrackers?: () => void;
  onRerunSingleTracker?: (agentType: string) => void;
  isTrackerBusy: boolean;
}

export function RoleplayHUDMobileWidgets({
  layout,
  mobileCompact,
  showWorldTracker,
  showPersonaTracker,
  showCharactersTracker,
  showInventoryTracker,
  showQuestsTracker,
  showCustomTracker,
  hasPlayerTrackerSections,
  worldFields,
  trackerTemperatureUnit,
  personaStats,
  personaStatus,
  presentCharacters,
  inventory,
  quests,
  customTrackerFields,
  onSaveLocation,
  onSaveDate,
  onSaveTime,
  onSaveWeather,
  onSaveTemperature,
  onUpdatePersonaStats,
  onUpdatePersonaStatus,
  onUpdatePresentCharacters,
  onUpdateInventory,
  onUpdateQuests,
  onUpdateCustomTrackerFields,
  manualTrackers,
  onRetriggerTrackers,
  onRerunSingleTracker,
  isTrackerBusy,
}: RoleplayHUDMobileWidgetsProps) {
  const triggerLabel = isTrackerBusy ? "Trackers running…" : "Run Trackers";

  return (
    <div className={cn("flex items-center gap-0.5 md:hidden", mobileCompact && "shrink-0")}>
      {showWorldTracker && (
        <CombinedWorldWidget
          location={worldFields.location}
          date={worldFields.date}
          time={worldFields.time}
          weather={worldFields.weather}
          temperature={worldFields.temperature}
          trackerTemperatureUnit={trackerTemperatureUnit}
          onSaveLocation={onSaveLocation}
          onSaveDate={onSaveDate}
          onSaveTime={onSaveTime}
          onSaveWeather={onSaveWeather}
          onSaveTemperature={onSaveTemperature}
          layout={layout}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {hasPlayerTrackerSections && (
        <CombinedPlayerWidget
          layout={layout}
          showPersona={showPersonaTracker}
          showCharacters={showCharactersTracker}
          showInventory={showInventoryTracker}
          showQuests={showQuestsTracker}
          showCustomTracker={showCustomTracker}
          personaStats={personaStats}
          onUpdatePersonaStats={onUpdatePersonaStats}
          personaStatus={personaStatus}
          onUpdatePersonaStatus={onUpdatePersonaStatus}
          characters={presentCharacters}
          onUpdateCharacters={onUpdatePresentCharacters}
          inventory={inventory}
          onUpdateInventory={onUpdateInventory}
          quests={quests}
          onUpdateQuests={onUpdateQuests}
          customTrackerFields={customTrackerFields}
          onUpdateCustomTracker={onUpdateCustomTrackerFields}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {manualTrackers && onRetriggerTrackers && (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            onRetriggerTrackers();
          }}
          disabled={isTrackerBusy}
          className={cn(MOBILE_HUD_BTN, "text-foreground/75 disabled:opacity-50")}
          title={triggerLabel}
          aria-label={triggerLabel}
        >
          <RefreshCw size="0.875rem" className={cn("shrink-0", isTrackerBusy && "animate-spin")} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
