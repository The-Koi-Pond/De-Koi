import { cn } from "../../../../../shared/lib/utils";
import { ActionsGroup } from "../RoleplayHUDActionsGroup";
import { TrackerPanelToggleButton } from "../RoleplayHUDWidgetShell";
import { RoleplayHUDDesktopWidgets } from "./RoleplayHUDDesktopWidgets";
import { RoleplayHUDMobileWidgets } from "./RoleplayHUDMobileWidgets";
import { useRoleplayHUDController, type RoleplayHUDProps } from "./use-roleplay-hud-controller";

export function RoleplayHUD({
  chatId,
  characterCount: _characterCount,
  layout = "top",
  isStreaming,
  onRetriggerTrackers,
  onRerunSingleTracker,
  onRetryFailedAgents,
  onRetryAgent,
  manualTrackers,
  mobileCompact,
  enabledAgentTypes,
  injectionSourceMessages,
}: RoleplayHUDProps) {
  const controller = useRoleplayHUDController({
    chatId,
    isStreaming,
    enabledAgentTypes,
  });

  const isVertical = layout === "left" || layout === "right";

  return (
    <div
      className={cn(
        "rpg-hud",
        isVertical ? "flex flex-col items-center gap-1.5" : "flex items-center gap-1.5",
        mobileCompact && "flex-1 min-w-0",
      )}
    >
      {controller.trackerPanelEnabled && !controller.trackerPanelOpen && (
        <TrackerPanelToggleButton onToggle={controller.toggleTrackerPanel} />
      )}

      <ActionsGroup
        chatId={chatId}
        injectionSourceMessages={injectionSourceMessages}
        agentConfigs={controller.agentConfigs}
        isVertical={isVertical}
        agentsOpen={controller.agentsOpen}
        setAgentsOpen={controller.setAgentsOpen}
        isAgentProcessing={controller.isAgentProcessing}
        isGenerationBusy={controller.isTrackerBusy}
        thoughtBubbles={controller.thoughtBubbles}
        clearThoughtBubbles={controller.clearThoughtBubbles}
        dismissThoughtBubble={controller.dismissThoughtBubble}
        enabledAgentTypes={controller.enabledAgentTypes}
        clearTrackerState={controller.clearTrackerState}
        onRetriggerTrackers={onRetriggerTrackers}
        onRetryFailedAgents={onRetryFailedAgents}
        onRetryAgent={onRetryAgent}
        failedAgentTypes={controller.failedAgentTypes}
        failedAgentFailures={controller.failedAgentFailures}
        showInjectionsTab={controller.showInjectionsTab}
      />

      {controller.showMobileTrackerWidgets && (
        <RoleplayHUDMobileWidgets
          layout={layout}
          mobileCompact={mobileCompact}
          showWorldTracker={controller.showWorldTracker}
          showPersonaTracker={controller.showPersonaTracker}
          showCharactersTracker={controller.showCharactersTracker}
          showInventoryTracker={controller.showInventoryTracker}
          showQuestsTracker={controller.showQuestsTracker}
          showCustomTracker={controller.showCustomTracker}
          hasPlayerTrackerSections={controller.hasPlayerTrackerSections}
          worldFields={controller.worldFields}
          trackerTemperatureUnit={controller.trackerTemperatureUnit}
          personaStats={controller.personaStats}
          personaStatus={controller.personaStatus}
          presentCharacters={controller.presentCharacters}
          inventory={controller.inventory}
          quests={controller.quests}
          customTrackerFields={controller.customTrackerFields}
          onSaveLocation={controller.handleSaveLocation}
          onSaveDate={controller.handleSaveDate}
          onSaveTime={controller.handleSaveTime}
          onSaveWeather={controller.handleSaveWeather}
          onSaveTemperature={controller.handleSaveTemperature}
          onUpdatePersonaStats={controller.handleUpdatePersonaStats}
          onUpdatePersonaStatus={controller.handleUpdatePersonaStatus}
          onUpdatePresentCharacters={controller.handleUpdatePresentCharacters}
          onUpdateInventory={controller.handleUpdateInventory}
          onUpdateQuests={controller.handleUpdateQuests}
          onUpdateCustomTrackerFields={controller.handleUpdateCustomTrackerFields}
          manualTrackers={manualTrackers}
          onRetriggerTrackers={onRetriggerTrackers}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerBusy={controller.isTrackerBusy}
        />
      )}

      {controller.showDesktopTrackerWidgets && (
        <RoleplayHUDDesktopWidgets
          chatId={chatId}
          layout={layout}
          showWorldTracker={controller.showWorldTracker}
          showPersonaTracker={controller.showPersonaTracker}
          showCharactersTracker={controller.showCharactersTracker}
          showInventoryTracker={controller.showInventoryTracker}
          showQuestsTracker={controller.showQuestsTracker}
          showCustomTracker={controller.showCustomTracker}
          worldFields={controller.worldFields}
          trackerTemperatureUnit={controller.trackerTemperatureUnit}
          personaStats={controller.personaStats}
          personaStatus={controller.personaStatus}
          presentCharacters={controller.presentCharacters}
          inventory={controller.inventory}
          quests={controller.quests}
          customTrackerFields={controller.customTrackerFields}
          onSaveLocation={controller.handleSaveLocation}
          onSaveDate={controller.handleSaveDate}
          onSaveTime={controller.handleSaveTime}
          onSaveWeather={controller.handleSaveWeather}
          onSaveTemperature={controller.handleSaveTemperature}
          onUpdatePersonaStats={controller.handleUpdatePersonaStats}
          onUpdatePersonaStatus={controller.handleUpdatePersonaStatus}
          onUpdatePresentCharacters={controller.handleUpdatePresentCharacters}
          onUpdateInventory={controller.handleUpdateInventory}
          onUpdateQuests={controller.handleUpdateQuests}
          onUpdateCustomTrackerFields={controller.handleUpdateCustomTrackerFields}
          manualTrackers={manualTrackers}
          onRetriggerTrackers={onRetriggerTrackers}
          onRerunSingleTracker={onRerunSingleTracker}
          isTrackerBusy={controller.isTrackerBusy}
        />
      )}
    </div>
  );
}
