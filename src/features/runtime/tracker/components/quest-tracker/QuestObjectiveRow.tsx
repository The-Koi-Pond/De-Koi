import { CheckSquare2, Square, X } from "lucide-react";
import type { QuestObjective } from "../../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../../shared/lib/utils";
import { InlineEdit } from "../tracker-data-sidebar.controls";
import { visibleText } from "../tracker-display.helpers";
import { getQuestTextWrapClass, type QuestTextLineCount } from "./quest-layout";
import "../../styles/quest-row.css";

export function QuestObjectiveRow({
  objective,
  lineCount,
  onToggle,
  onUpdateText,
  onRemove,
  deleteMode = false,
}: {
  objective: QuestObjective;
  lineCount: QuestTextLineCount;
  onToggle?: () => void;
  onUpdateText?: (text: string) => void;
  onRemove?: () => void;
  deleteMode?: boolean;
}) {
  const isWrapped = lineCount > 1;
  const wrapClass = getQuestTextWrapClass(lineCount);
  const toggleLabel = objective.completed ? "Mark objective incomplete" : "Mark objective complete";
  const removeLabel = `Remove ${visibleText(objective.text, "objective")}`;
  const previewLineCount = lineCount === 3 ? 3 : lineCount === 2 ? 2 : undefined;

  return (
    <div
      className={cn(
        "tracker-quest-objective-row",
        isWrapped ? "tracker-quest-objective-row--wrapped" : "tracker-quest-objective-row--single-line",
        deleteMode && onRemove ? "grid-cols-[1rem_minmax(0,1fr)_1rem]" : "grid-cols-[1rem_minmax(0,1fr)]",
      )}
    >
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-pressed={objective.completed}
          className={cn(
            "tracker-quest-objective-row__toggle",
            objective.completed && "tracker-quest-objective-row__toggle--completed",
            isWrapped && "tracker-quest-objective-row__toggle--wrapped",
          )}
        >
          {objective.completed ? <CheckSquare2 size="0.6875rem" /> : <Square size="0.6875rem" />}
        </button>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "tracker-quest-objective-row__status",
            objective.completed && "tracker-quest-objective-row__status--completed",
            isWrapped && "tracker-quest-objective-row__toggle--wrapped",
          )}
        >
          {objective.completed ? <CheckSquare2 size="0.6875rem" /> : <Square size="0.6875rem" />}
        </span>
      )}

      {onUpdateText ? (
        <InlineEdit
          value={objective.text}
          onSave={(text) => onUpdateText(text || "Objective")}
          placeholder="Objective"
          title={visibleText(objective.text, "Objective")}
          previewLineCount={previewLineCount}
          showEditHint={false}
          className={cn(
            "tracker-quest-objective-row__edit",
            isWrapped ? "tracker-quest-objective-row__edit--wrapped" : "tracker-quest-objective-row__edit--single-line",
            objective.completed && "tracker-quest-objective-row__edit--completed",
          )}
        />
      ) : (
        <span
          title={visibleText(objective.text, "Objective")}
          className={cn(
            "tracker-quest-objective-row__text",
            wrapClass,
            objective.completed && "tracker-quest-objective-row__text--completed",
          )}
        >
          {visibleText(objective.text, "Objective")}
        </span>
      )}

      {deleteMode && onRemove && (
        <button
          type="button"
          onClick={onRemove}
          title={removeLabel}
          aria-label={removeLabel}
          className="tracker-quest-objective-row__remove"
        >
          <X size="0.625rem" />
        </button>
      )}
    </div>
  );
}
