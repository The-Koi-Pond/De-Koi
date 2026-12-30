import { CheckCircle2, Circle, Plus, Target, X } from "lucide-react";
import type { QuestProgress } from "../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../shared/lib/utils";
import {
  addQuestObjective,
  removeQuestObjective,
  toggleQuestObjectiveCompletion,
  updateQuestObjectiveText,
} from "../../../runtime/world-state/index";
import { InlineEdit } from "./RoleplayHUDInlineEdit";

interface QuestCardEditableProps {
  quest: QuestProgress;
  onUpdate: (quest: QuestProgress) => void;
  onRemove: () => void;
}

export function QuestCardEditable({ quest, onUpdate, onRemove }: QuestCardEditableProps) {
  const total = quest.objectives.length;
  const completed = quest.objectives.filter((objective) => objective.completed).length;

  return (
    <div className="group/quest rounded-lg border border-[var(--border)]/70 bg-[var(--background)]/40 p-2">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onUpdate({ ...quest, completed: !quest.completed })}
          title={quest.completed ? "Mark incomplete" : "Mark complete"}
          aria-label={quest.completed ? "Mark quest incomplete" : "Mark quest complete"}
          className={cn(
            "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded transition-colors",
            quest.completed ? "text-emerald-400 hover:text-emerald-300" : "text-amber-400 hover:text-amber-300",
          )}
        >
          {quest.completed ? (
            <CheckCircle2 size="0.75rem" aria-hidden="true" />
          ) : (
            <Target size="0.75rem" aria-hidden="true" />
          )}
        </button>

        <InlineEdit
          value={quest.name}
          onSave={(name) => onUpdate({ ...quest, name })}
          placeholder="Quest name"
          className={cn(
            "min-w-0 flex-1 text-[0.6875rem] font-medium text-[var(--foreground)]",
            quest.completed && "line-through opacity-50",
          )}
        />

        {total > 0 && (
          <span className="shrink-0 text-[0.625rem] tabular-nums text-[var(--muted-foreground)]">
            {completed}/{total}
          </span>
        )}

        <button
          type="button"
          onClick={onRemove}
          title="Remove quest"
          aria-label={`Remove ${quest.name || "quest"}`}
          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] md:opacity-0 md:group-hover/quest:opacity-100 md:focus-visible:opacity-100"
        >
          <X size="0.625rem" aria-hidden="true" />
        </button>
      </div>

      {!quest.completed && (
        <div className="mt-1.5 space-y-1 pl-4">
          {quest.objectives.map((objective, idx) => (
            <div key={objective.objectiveId || idx} className="group/obj flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onUpdate(toggleQuestObjectiveCompletion(quest, idx))}
                aria-label={objective.completed ? "Mark objective incomplete" : "Mark objective complete"}
                className={cn(
                  "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded transition-colors",
                  objective.completed
                    ? "text-emerald-400 hover:text-emerald-300"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                {objective.completed ? (
                  <CheckCircle2 size="0.6875rem" aria-hidden="true" />
                ) : (
                  <Circle size="0.6875rem" aria-hidden="true" />
                )}
              </button>

              <InlineEdit
                value={objective.text}
                onSave={(text) => onUpdate(updateQuestObjectiveText(quest, idx, text))}
                placeholder="Objective"
                className={cn(
                  "min-w-0 flex-1 text-[0.625rem] text-[var(--foreground)]/90",
                  objective.completed && "line-through opacity-50",
                )}
              />

              <button
                type="button"
                onClick={() => onUpdate(removeQuestObjective(quest, idx))}
                aria-label="Remove objective"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] md:opacity-0 md:group-hover/obj:opacity-100 md:focus-visible:opacity-100"
              >
                <X size="0.5625rem" aria-hidden="true" />
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={() => onUpdate(addQuestObjective(quest))}
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[0.625rem] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Plus size="0.5625rem" aria-hidden="true" />
            <span>objective</span>
          </button>
        </div>
      )}
    </div>
  );
}
