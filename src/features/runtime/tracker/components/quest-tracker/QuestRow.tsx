import { CheckCircle2, Circle, Plus, X } from "lucide-react";
import type { QuestProgress } from "../../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../../shared/lib/utils";
import {
  addQuestObjective,
  removeQuestObjective,
  toggleQuestObjectiveCompletion,
  updateQuestObjectiveText,
} from "../../../world-state/index";
import { TRACKER_BAR } from "../tracker-data-sidebar.constants";
import { InlineEdit } from "../tracker-data-sidebar.controls";
import { visibleText } from "../tracker-display.helpers";
import { getQuestTextWrapClass, type QuestTextLineCount } from "./quest-layout";
import { QuestObjectiveRow } from "./QuestObjectiveRow";
import "../../styles/quest-row.css";

export function QuestRow({
  quest,
  lineCount,
  onUpdate,
  onRemove,
  addMode = false,
  deleteMode = false,
}: {
  quest: QuestProgress;
  lineCount: QuestTextLineCount;
  onUpdate?: (quest: QuestProgress) => void;
  onRemove?: () => void;
  addMode?: boolean;
  deleteMode?: boolean;
}) {
  const objectives = quest.objectives ?? [];
  const totalObjectives = objectives.length;
  const completedObjectives = objectives.filter((objective) => objective.completed).length;
  const isComplete = quest.completed || (totalObjectives > 0 && completedObjectives === totalObjectives);
  const progressRatio = totalObjectives > 0 ? completedObjectives / totalObjectives : quest.completed ? 1 : 0;
  const badgeText =
    totalObjectives > 0 ? `${completedObjectives}/${totalObjectives}` : quest.completed ? "done" : "open";
  const isWrapped = lineCount > 1;
  const wrapClass = getQuestTextWrapClass(lineCount);
  const toggleLabel = quest.completed ? "Mark quest incomplete" : "Mark quest complete";
  const removeLabel = `Remove ${visibleText(quest.name, "quest")}`;
  const previewLineCount = lineCount === 3 ? 3 : lineCount === 2 ? 2 : undefined;
  const showObjectiveList = totalObjectives > 0 || (addMode && !!onUpdate);

  return (
    <div className={cn("tracker-quest-row", quest.completed && "tracker-quest-row--completed")}>
      <div aria-hidden="true" className="tracker-quest-row__top-rule" />

      <div
        className={cn(
          "grid gap-1 px-1 py-1",
          isWrapped ? "items-start" : "items-center",
          deleteMode && onRemove ? "grid-cols-[1rem_minmax(0,1fr)_auto_1rem]" : "grid-cols-[1rem_minmax(0,1fr)_auto]",
        )}
      >
        {onUpdate ? (
          <button
            type="button"
            onClick={() => onUpdate({ ...quest, completed: !quest.completed })}
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-pressed={quest.completed}
            className={cn("tracker-quest-row__toggle", quest.completed && "tracker-quest-row__toggle--completed")}
          >
            {quest.completed ? <CheckCircle2 size="0.75rem" /> : <Circle size="0.75rem" />}
          </button>
        ) : (
          <span
            aria-hidden="true"
            className={cn("tracker-quest-row__status", quest.completed && "tracker-quest-row__toggle--completed")}
          >
            {quest.completed ? <CheckCircle2 size="0.75rem" /> : <Circle size="0.75rem" />}
          </span>
        )}

        {onUpdate ? (
          <InlineEdit
            value={quest.name}
            onSave={(name) => onUpdate({ ...quest, name: name || "Quest" })}
            placeholder="Quest"
            title={visibleText(quest.name, "Quest")}
            previewLineCount={previewLineCount}
            showEditHint={false}
            className={cn(
              "tracker-quest-row__title-edit",
              isWrapped ? "tracker-quest-row__title-edit--wrapped" : "tracker-quest-row__title-edit--single-line",
              quest.completed && "tracker-quest-row__title-edit--completed",
            )}
          />
        ) : (
          <span
            title={visibleText(quest.name, "Quest")}
            className={cn(
              "tracker-quest-row__title-static",
              wrapClass,
              quest.completed && "tracker-quest-row__title-static--completed",
            )}
          >
            {visibleText(quest.name, "Quest")}
          </span>
        )}

        <span className="tracker-quest-row__count">{badgeText}</span>

        {deleteMode && onRemove && (
          <button
            type="button"
            onClick={onRemove}
            title={removeLabel}
            aria-label={removeLabel}
            className="tracker-quest-row__remove"
          >
            <X size="0.625rem" />
          </button>
        )}
      </div>

      <div className={cn("tracker-quest-row__progress", TRACKER_BAR)}>
        <div
          className={cn("tracker-quest-row__progress-fill", isComplete && "tracker-quest-row__progress-fill--complete")}
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressRatio))})` }}
        />
      </div>

      {showObjectiveList && (
        <div className="tracker-quest-row__objective-list">
          <span
            aria-hidden="true"
            className={cn(
              "tracker-quest-row__objective-connector",
              addMode && onUpdate
                ? "tracker-quest-row__objective-connector--long"
                : "tracker-quest-row__objective-connector--short",
            )}
          />
          {objectives.map((objective, objectiveIndex) => (
            <QuestObjectiveRow
              key={objective.objectiveId || `${quest.questEntryId}-obj-${objectiveIndex}`}
              objective={objective}
              lineCount={lineCount}
              deleteMode={deleteMode}
              onToggle={onUpdate ? () => onUpdate(toggleQuestObjectiveCompletion(quest, objectiveIndex)) : undefined}
              onUpdateText={
                onUpdate ? (text) => onUpdate(updateQuestObjectiveText(quest, objectiveIndex, text)) : undefined
              }
              onRemove={onUpdate ? () => onUpdate(removeQuestObjective(quest, objectiveIndex)) : undefined}
            />
          ))}
          {addMode && onUpdate && (
            <button
              type="button"
              onClick={() => onUpdate(addQuestObjective(quest))}
              className="tracker-quest-row__add-objective"
            >
              <span className="inline-flex items-center justify-center" aria-hidden="true">
                <Plus size="0.625rem" />
              </span>
              <span>Add objective</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
