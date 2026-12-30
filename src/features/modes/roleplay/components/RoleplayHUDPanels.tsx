import { Swords, X } from "lucide-react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
} from "../../../../engine/contracts/types/tracker-state";
import { CharactersTrackerSection } from "./RoleplayHUDCharactersTrackerSection";
import { CustomTrackerSection } from "./RoleplayHUDCustomTrackerSection";
import { InventoryTrackerSection } from "./RoleplayHUDInventoryTrackerSection";
import { PersonaTrackerSection } from "./RoleplayHUDPersonaTrackerSection";
import { QuestsTrackerSection } from "./RoleplayHUDQuestsTrackerSection";
import type { TrackerRetryControls } from "./RoleplayHUDTrackerSectionLayout";

interface CombinedPlayerPanelProps extends TrackerRetryControls {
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
  onClose: () => void;
}

export function CombinedPlayerPanel({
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
  onClose,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CombinedPlayerPanelProps) {
  return (
    <div className="flex flex-col text-[var(--popover-foreground)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Swords size="0.75rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">Trackers</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close"
          className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <X size="0.75rem" aria-hidden="true" />
        </button>
      </div>

      <div className="max-h-[min(calc(75vh-2rem),30rem)] divide-y divide-[var(--border)] overflow-y-auto">
        {showPersona && (
          <PersonaTrackerSection
            stats={personaStats}
            onUpdate={onUpdatePersonaStats}
            status={personaStatus}
            onUpdateStatus={onUpdatePersonaStatus}
            layout="combined"
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        )}

        {showCharacters && (
          <CharactersTrackerSection
            characters={characters}
            onUpdate={onUpdateCharacters}
            chatId={chatId}
            layout="combined"
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        )}

        {showInventory && <InventoryTrackerSection items={inventory} onUpdate={onUpdateInventory} layout="combined" />}

        {showQuests && (
          <QuestsTrackerSection
            quests={quests}
            onUpdate={onUpdateQuests}
            layout="combined"
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        )}

        {showCustomTracker && (
          <CustomTrackerSection
            fields={customTrackerFields}
            onUpdate={onUpdateCustomTracker}
            layout="combined"
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        )}
      </div>
    </div>
  );
}

interface PersonaStatsPanelProps extends TrackerRetryControls {
  bars: CharacterStat[];
  onUpdate: (bars: CharacterStat[]) => void;
  status?: string;
  onUpdateStatus?: (status: string) => void;
}

export function PersonaStatsPanel({
  bars,
  onUpdate,
  status = "",
  onUpdateStatus,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: PersonaStatsPanelProps) {
  return (
    <PersonaTrackerSection
      stats={bars}
      onUpdate={onUpdate}
      status={status}
      onUpdateStatus={onUpdateStatus}
      layout="panel"
      onRerunSingleTracker={onRerunSingleTracker}
      isTrackerRetryBusy={isTrackerRetryBusy}
    />
  );
}

interface CharactersPanelProps extends TrackerRetryControls {
  characters: PresentCharacter[];
  onUpdate: (chars: PresentCharacter[]) => void;
  chatId?: string;
}

export function CharactersPanel({
  characters,
  onUpdate,
  chatId,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CharactersPanelProps) {
  return (
    <CharactersTrackerSection
      characters={characters}
      onUpdate={onUpdate}
      chatId={chatId}
      layout="panel"
      onRerunSingleTracker={onRerunSingleTracker}
      isTrackerRetryBusy={isTrackerRetryBusy}
    />
  );
}

interface InventoryPanelProps {
  items: InventoryItem[];
  onUpdate: (items: InventoryItem[]) => void;
}

export function InventoryPanel({ items, onUpdate }: InventoryPanelProps) {
  return <InventoryTrackerSection items={items} onUpdate={onUpdate} layout="panel" />;
}

interface QuestsPanelProps extends TrackerRetryControls {
  quests: QuestProgress[];
  onUpdate: (quests: QuestProgress[]) => void;
}

export function QuestsPanel({ quests, onUpdate, onRerunSingleTracker, isTrackerRetryBusy }: QuestsPanelProps) {
  return (
    <QuestsTrackerSection
      quests={quests}
      onUpdate={onUpdate}
      layout="panel"
      onRerunSingleTracker={onRerunSingleTracker}
      isTrackerRetryBusy={isTrackerRetryBusy}
    />
  );
}

interface CustomTrackerPanelProps extends TrackerRetryControls {
  fields: CustomTrackerField[];
  onUpdate: (fields: CustomTrackerField[]) => void;
}

export function CustomTrackerPanel({
  fields,
  onUpdate,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CustomTrackerPanelProps) {
  return (
    <CustomTrackerSection
      fields={fields}
      onUpdate={onUpdate}
      layout="panel"
      onRerunSingleTracker={onRerunSingleTracker}
      isTrackerRetryBusy={isTrackerRetryBusy}
    />
  );
}
