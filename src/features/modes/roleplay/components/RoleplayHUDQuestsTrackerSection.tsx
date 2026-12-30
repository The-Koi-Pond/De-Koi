import { Plus } from "lucide-react";
import type { QuestProgress } from "../../../../engine/contracts/types/tracker-state";
import {
  TRACKER_SECTION_AGENT_TYPES,
  appendTrackerListItem,
  createManualQuest,
  removeTrackerListItem,
  replaceTrackerListItem,
} from "../../../runtime/world-state/index";
import { TrackerSectionRefresh } from "./RoleplayHUDPanelPrimitives";
import { QuestCardEditable } from "./RoleplayHUDQuestControls";
import {
  bodyClass,
  emptyClass,
  headerClass,
  sectionPadding,
  type TrackerRetryControls,
  type TrackerSectionLayout,
} from "./RoleplayHUDTrackerSectionLayout";

interface QuestsTrackerSectionProps extends TrackerRetryControls {
  quests: QuestProgress[];
  onUpdate: (quests: QuestProgress[]) => void;
  layout?: TrackerSectionLayout;
}

export function QuestsTrackerSection({
  quests,
  onUpdate,
  layout = "panel",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: QuestsTrackerSectionProps) {
  return (
    <div className={sectionPadding(layout)}>
      <div className={headerClass(layout)}>
        <span className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          Quests ({quests.length})
        </span>
        <div className="flex items-center gap-1">
          <TrackerSectionRefresh
            agentType={TRACKER_SECTION_AGENT_TYPES.quests}
            onRerunSingleTracker={onRerunSingleTracker}
            busy={isTrackerRetryBusy}
            title="Re-run quest tracker only"
          />
          <button
            type="button"
            onClick={() => onUpdate(appendTrackerListItem(quests, createManualQuest()))}
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/10"
          >
            <Plus size="0.625rem" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>

      <div className={bodyClass(layout, "space-y-1.5")}>
        {quests.length === 0 ? (
          <p className={emptyClass(layout)}>No active quests</p>
        ) : (
          quests.map((quest, idx) => (
            <QuestCardEditable
              key={quest.questEntryId || idx}
              quest={quest}
              onUpdate={(updated) => onUpdate(replaceTrackerListItem(quests, idx, updated))}
              onRemove={() => onUpdate(removeTrackerListItem(quests, idx))}
            />
          ))
        )}
      </div>
    </div>
  );
}
