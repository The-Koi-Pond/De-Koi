import { RefreshCw, Sparkles } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";
import {
  TRACKER_SECTION_AGENT_TYPES,
  TRACKER_SECTION_RERUN_TITLES,
  type TrackerPanelSection,
} from "../../world-state/index";
import { useTrackerMutations } from "../hooks/use-tracker-mutations";
import type { TrackerPanelModel } from "../hooks/use-tracker-panel-model";
import { useTrackerRerun } from "../hooks/use-tracker-rerun";
import { CharacterTrackerPanel } from "./CharacterTrackerPanel";
import { CustomTrackerPanel } from "./CustomTrackerPanel";
import { PersonaInventoryPanel } from "./PersonaTrackerPanel";
import { QuestTrackerPanel } from "./QuestTrackerPanel";
import { SectionIconButton } from "./tracker-data-sidebar.controls";
import { WorldStatePanel } from "./WorldStatePanel";

export function TrackerSectionList({
  model,
  addMode,
  deleteMode,
}: {
  model: TrackerPanelModel;
  addMode: boolean;
  deleteMode: boolean;
}) {
  const { trackerRetryBusy, rerunTracker } = useTrackerRerun({
    activeChatId: model.activeChatId,
    enabledAgentTypes: model.enabledAgentTypes,
    flushPatch: model.flushPatch,
    gameStateRefreshing: model.gameStateRefreshing,
  });

  const mutations = useTrackerMutations({
    activeChatId: model.activeChatId,
    characterTrackerEnabled: model.enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.characters),
    presentCharacters: model.presentCharacters,
    inventory: model.inventory,
    quests: model.quests,
    personaStats: model.personaStats,
    customTrackerFields: model.customTrackerFields,
    getSnapshot: model.getSnapshot,
    patchField: model.patchField,
    patchPlayerStats: model.patchPlayerStats,
    removeFeaturedCharacterCard: model.removeFeaturedCharacterCard,
  });

  const renderRerunAction = (section: TrackerPanelSection) => {
    const agentType = TRACKER_SECTION_AGENT_TYPES[section];
    const title = TRACKER_SECTION_RERUN_TITLES[section];

    return (
      <SectionIconButton
        title={title}
        ariaLabel={title}
        disabled={trackerRetryBusy}
        onClick={() => void rerunTracker(agentType)}
      >
        <RefreshCw size="0.625rem" className={cn(trackerRetryBusy && "animate-spin")} />
      </SectionIconButton>
    );
  };

  const renderSection = (section: TrackerPanelSection) => {
    const collapsed = Boolean(model.trackerPanelCollapsedSections[section]);
    const onToggleCollapsed = () => model.toggleTrackerPanelSectionCollapsed(section);

    switch (section) {
      case "world":
        return (
          <WorldStatePanel
            key="world"
            state={model.gameState}
            trackerPanelSizeProfile={model.trackerPanelSizeProfile}
            trackerTemperatureUnit={model.trackerTemperatureUnit}
            action={renderRerunAction("world")}
            onSaveField={model.patchField}
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
          />
        );

      case "persona":
        return (
          <PersonaInventoryPanel
            key="persona"
            persona={model.activePersona}
            personaStats={model.personaStats}
            inventory={model.inventory}
            status={model.playerStats?.status ?? ""}
            spriteExpressions={model.spriteExpressions}
            expressionSpritesEnabled={model.trackerPanelUseExpressionSprites}
            trackerPanelSide={model.trackerPanelSide}
            onUpdatePersonaStats={mutations.updatePersonaStats}
            onAddPersonaStat={mutations.addPersonaStat}
            onSaveStatus={mutations.savePersonaStatus}
            onUpdateInventoryItem={mutations.updateInventoryItem}
            onRemoveInventoryItem={mutations.removeInventoryItem}
            onAddInventoryItem={mutations.addInventoryItem}
            addMode={addMode}
            deleteMode={deleteMode}
            action={renderRerunAction("persona")}
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
          />
        );

      case "characters":
        return (
          <CharacterTrackerPanel
            key="characters"
            characters={model.presentCharacters}
            featuredCharacterCards={model.featuredCharacterCards}
            onToggleFeaturedCharacter={model.toggleFeaturedCharacterCard}
            onUpdateCharacter={mutations.updateCharacter}
            onRemoveCharacter={mutations.removeCharacter}
            onAddCharacter={mutations.addCharacter}
            onUploadAvatar={mutations.openAvatarUpload}
            resolveSpriteCharacterId={model.resolveSpriteCharacterId}
            pictureById={model.characterSpriteLookup.pictureById}
            profileColorsById={model.characterSpriteLookup.profileColorsById}
            spriteExpressions={model.spriteExpressions}
            expressionSpritesEnabled={model.trackerPanelUseExpressionSprites}
            trackerPanelSide={model.trackerPanelSide}
            sizeProfile={model.trackerPanelSizeProfile}
            thoughtBubbleDisplay={model.trackerPanelThoughtBubbleDisplay}
            dockedThoughtsAlwaysVisible={model.trackerPanelDockedThoughtsAlwaysVisible}
            addMode={addMode}
            deleteMode={deleteMode}
            action={
              <div className="flex items-center gap-0.5">
                <SectionIconButton
                  tone="feature"
                  pressed={mutations.autoGenerateCharacterAvatars}
                  disabled={
                    !mutations.canToggleAutoGenerateCharacterAvatars || mutations.isUpdatingAutoGenerateCharacterAvatars
                  }
                  title={
                    mutations.autoGenerateCharacterAvatars
                      ? "Disable automatic character avatar generation"
                      : "Enable automatic character avatar generation"
                  }
                  ariaLabel={
                    mutations.autoGenerateCharacterAvatars
                      ? "Disable automatic character avatar generation"
                      : "Enable automatic character avatar generation"
                  }
                  onClick={mutations.toggleAutoGenerateCharacterAvatars}
                >
                  <Sparkles size="0.625rem" />
                </SectionIconButton>
                {renderRerunAction("characters")}
              </div>
            }
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
          />
        );

      case "quests":
        return (
          <QuestTrackerPanel
            key="quests"
            quests={model.quests}
            sizeProfile={model.trackerPanelSizeProfile}
            onUpdateQuest={mutations.updateQuest}
            onRemoveQuest={mutations.removeQuest}
            onAddQuest={mutations.addQuest}
            addMode={addMode}
            deleteMode={deleteMode}
            action={renderRerunAction("quests")}
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
          />
        );

      case "custom":
        return (
          <CustomTrackerPanel
            key="custom"
            fields={model.customTrackerFields}
            sizeProfile={model.trackerPanelSizeProfile}
            onUpdateFields={mutations.updateCustomFields}
            addMode={addMode}
            deleteMode={deleteMode}
            action={renderRerunAction("custom")}
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
          />
        );
    }
  };

  return (
    <div className="flex min-w-0 flex-col">
      <input
        ref={mutations.avatarFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={mutations.handleAvatarFileInputChange}
      />
      {model.orderedTrackerSections.map(renderSection)}
    </div>
  );
}
