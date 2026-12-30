import type { ReactNode } from "react";
import { ScrollText } from "lucide-react";
import type { QuestProgress } from "../../../../../engine/contracts/types/tracker-state";
import type { TrackerPanelSizeProfile } from "../../../../../shared/stores/ui.store";
import { cn } from "../../../../../shared/lib/utils";
import { AddRowButton, EmptySection, InlineAddRow, SectionHeader } from "../tracker-data-sidebar.controls";
import { getQuestTextLineCount } from "./quest-layout";
import { QuestRow } from "./QuestRow";

export function QuestBoard({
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
  const completedQuests = quests.filter((quest) => quest.completed).length;
  const lineCount = getQuestTextLineCount(sizeProfile, quests.length);
  const addAction = addMode && onAddQuest ? <AddRowButton label="Add quest" onClick={onAddQuest} /> : undefined;

  return (
    <div className="relative z-[1]">
      <SectionHeader
        icon={<ScrollText size="0.6875rem" />}
        title="Quest Board"
        badge={quests.length > 0 ? `${completedQuests}/${quests.length}` : undefined}
        action={action}
        addAction={addAction}
        collapsed={collapsed}
        onToggle={onToggleCollapsed}
      />

      {!collapsed && (
        <div className="py-1">
          {quests.length === 0 ? (
            addMode && onAddQuest ? (
              <div className="px-1">
                <InlineAddRow label="Add quest" onClick={onAddQuest} />
              </div>
            ) : (
              <EmptySection text="Quest board empty." />
            )
          ) : (
            <div className={cn("grid gap-1", quests.length > 1 && "@min-[380px]:grid-cols-2")}>
              {quests.map((quest, index) => {
                const key = quest.questEntryId || `quest-${index}`;
                return (
                  <QuestRow
                    key={key}
                    quest={quest}
                    lineCount={lineCount}
                    addMode={addMode}
                    deleteMode={deleteMode}
                    onUpdate={onUpdateQuest ? (next) => onUpdateQuest(quest.questEntryId, next) : undefined}
                    onRemove={onRemoveQuest ? () => onRemoveQuest(quest.questEntryId) : undefined}
                  />
                );
              })}
            </div>
          )}

          {quests.length > 0 && addMode && onAddQuest && (
            <div className="mt-1 px-1">
              <InlineAddRow label="Add quest" onClick={onAddQuest} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
