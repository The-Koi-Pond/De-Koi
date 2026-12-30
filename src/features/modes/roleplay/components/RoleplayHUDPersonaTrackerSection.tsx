import type { CharacterStat } from "../../../../engine/contracts/types/tracker-state";
import {
  TRACKER_SECTION_AGENT_TYPES,
  removeTrackerListItem,
  replaceTrackerListItem,
} from "../../../runtime/world-state/index";
import { PersonaStatusField, TrackerSectionRefresh } from "./RoleplayHUDPanelPrimitives";
import { StatBarEditable } from "./RoleplayHUDStatControls";
import {
  bodyClass,
  emptyClass,
  headerClass,
  sectionPadding,
  type TrackerRetryControls,
  type TrackerSectionLayout,
} from "./RoleplayHUDTrackerSectionLayout";

interface PersonaTrackerSectionProps extends TrackerRetryControls {
  stats: CharacterStat[];
  onUpdate: (stats: CharacterStat[]) => void;
  status?: string;
  onUpdateStatus?: (status: string) => void;
  layout?: TrackerSectionLayout;
}

export function PersonaTrackerSection({
  stats,
  onUpdate,
  status = "",
  onUpdateStatus,
  layout = "panel",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: PersonaTrackerSectionProps) {
  if (layout === "panel") {
    return (
      <div>
        <div className="border-b border-[var(--border)] p-2">
          <PersonaStatusField value={status} onSave={onUpdateStatus} />
        </div>

        <div className={headerClass("panel")}>
          <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">Persona Stats</span>
          <TrackerSectionRefresh
            agentType={TRACKER_SECTION_AGENT_TYPES.persona}
            onRerunSingleTracker={onRerunSingleTracker}
            busy={isTrackerRetryBusy}
            title="Re-run persona tracker (stats + inventory)"
          />
        </div>

        <div className={bodyClass("panel", "space-y-1.5")}>
          {stats.length === 0 ? (
            <p className={emptyClass("panel")}>No stats tracked</p>
          ) : (
            stats.map((stat, idx) => (
              <StatBarEditable
                key={stat.statId || idx}
                stat={stat}
                onUpdateName={(name) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, name }))}
                onUpdateValue={(value) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, value }))}
                onUpdateMax={(max) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, max }))}
                onRemove={() => onUpdate(removeTrackerListItem(stats, idx))}
              />
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={sectionPadding("combined")}>
      <div className="mb-2">
        <PersonaStatusField value={status} onSave={onUpdateStatus} />
      </div>

      <div className={headerClass("combined")}>
        <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">Persona Stats</span>
        <TrackerSectionRefresh
          agentType={TRACKER_SECTION_AGENT_TYPES.persona}
          onRerunSingleTracker={onRerunSingleTracker}
          busy={isTrackerRetryBusy}
          title="Re-run persona tracker (stats + inventory)"
        />
      </div>

      <div className={bodyClass("combined", "space-y-1.5")}>
        {stats.length === 0 ? (
          <p className={emptyClass("combined")}>No stats tracked</p>
        ) : (
          stats.map((stat, idx) => (
            <StatBarEditable
              key={stat.statId || idx}
              stat={stat}
              onUpdateName={(name) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, name }))}
              onUpdateValue={(value) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, value }))}
              onUpdateMax={(max) => onUpdate(replaceTrackerListItem(stats, idx, { ...stat, max }))}
            />
          ))
        )}
      </div>
    </div>
  );
}
