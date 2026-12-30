import type { ReactNode } from "react";
import type { QuestProgress } from "../../../../engine/contracts/types/tracker-state";
import type { TrackerPanelSizeProfile } from "../../../../shared/stores/ui.store";
import { TrackerReadabilityVeil } from "./tracker-data-sidebar.controls";
import { QuestBoard } from "./quest-tracker/QuestBoard";

export function QuestTrackerPanel({
  quests,
  sizeProfile,
  onUpdateQuest,
  onRemoveQuest,
  onAddQuest,
  addMode = false,
  deleteMode = false,
  action,
  collapsed = false,
  onToggleCollapsed,
}: {
  quests: QuestProgress[];
  sizeProfile: TrackerPanelSizeProfile;
  onUpdateQuest?: (questEntryId: string, quest: QuestProgress) => void;
  onRemoveQuest?: (questEntryId: string) => void;
  onAddQuest?: () => void;
  addMode?: boolean;
  deleteMode?: boolean;
  action?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  return (
    <div className="relative overflow-hidden border-b border-[var(--border)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.12] [background-image:radial-gradient(circle,color-mix(in_srgb,var(--foreground)_38%,transparent)_0.75px,transparent_1px)] [background-size:8px_8px]"
      />
      <TrackerReadabilityVeil />
      <QuestBoard
        quests={quests}
        sizeProfile={sizeProfile}
        onUpdateQuest={onUpdateQuest}
        onRemoveQuest={onRemoveQuest}
        onAddQuest={onAddQuest}
        addMode={addMode}
        deleteMode={deleteMode}
        action={action}
        collapsed={collapsed}
        onToggleCollapsed={onToggleCollapsed}
      />
    </div>
  );
}
