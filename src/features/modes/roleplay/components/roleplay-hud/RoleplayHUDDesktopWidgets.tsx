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
import {
  CharactersWidget,
  CustomTrackerWidget,
  InventoryWidget,
  PersonaStatsWidget,
  QuestsWidget,
} from "../RoleplayHUDTrackerWidgets";
import { WIDGET } from "../RoleplayHUDWidgetShell";
import { CombinedWorldWidget } from "../hud-world/index";

interface RoleplayHUDDesktopWidgetsProps {
  chatId: string;
  layout: HudPosition;
  showWorldTracker: boolean;
  showPersonaTracker: boolean;
  showCharactersTracker: boolean;
  showInventoryTracker: boolean;
  showQuestsTracker: boolean;
  showCustomTracker: boolean;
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

export function RoleplayHUDDesktopWidgets({
  chatId,
  layout,
  showWorldTracker,
  showPersonaTracker,
  showCharactersTracker,
  showInventoryTracker,
  showQuestsTracker,
  showCustomTracker,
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
}: RoleplayHUDDesktopWidgetsProps) {
  const triggerLabel = isTrackerBusy ? "Trackers running…" : "Run Trackers";

  return (
    <div className="hidden md:flex items-center gap-1.5">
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

      {showPersonaTracker && (
        <PersonaStatsWidget
          bars={personaStats}
          onUpdate={onUpdatePersonaStats}
          status={personaStatus}
          onUpdateStatus={onUpdatePersonaStatus}
          layout={layout}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {showCharactersTracker && (
        <CharactersWidget
          characters={presentCharacters}
          onUpdate={onUpdatePresentCharacters}
          chatId={chatId}
          layout={layout}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {showInventoryTracker && <InventoryWidget items={inventory} onUpdate={onUpdateInventory} layout={layout} />}

      {showQuestsTracker && (
        <QuestsWidget
          quests={quests}
          onUpdate={onUpdateQuests}
          layout={layout}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {showCustomTracker && (
        <CustomTrackerWidget
          fields={customTrackerFields}
          onUpdate={onUpdateCustomTrackerFields}
          layout={layout}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerRetryBusy={isTrackerBusy}
        />
      )}

      {manualTrackers && onRetriggerTrackers && (
        <button
          type="button"
          onClick={onRetriggerTrackers}
          disabled={isTrackerBusy}
          className={cn(WIDGET, "text-foreground/75 disabled:opacity-50")}
          title={triggerLabel}
          aria-label={triggerLabel}
        >
          <RefreshCw size="0.875rem" className={cn("shrink-0", isTrackerBusy && "animate-spin")} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
