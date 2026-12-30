import { Plus, SlidersHorizontal, X } from "lucide-react";
import type { CustomTrackerField } from "../../../../engine/contracts/types/tracker-state";
import {
  TRACKER_SECTION_AGENT_TYPES,
  appendTrackerListItem,
  createManualCustomTrackerField,
  removeTrackerListItem,
  replaceTrackerListItem,
} from "../../../runtime/world-state/index";
import { InlineEdit } from "./RoleplayHUDInlineEdit";
import { TrackerSectionRefresh } from "./RoleplayHUDPanelPrimitives";
import {
  bodyClass,
  emptyClass,
  headerClass,
  sectionPadding,
  type TrackerRetryControls,
  type TrackerSectionLayout,
} from "./RoleplayHUDTrackerSectionLayout";

interface CustomTrackerSectionProps extends TrackerRetryControls {
  fields: CustomTrackerField[];
  onUpdate: (fields: CustomTrackerField[]) => void;
  layout?: TrackerSectionLayout;
}

export function CustomTrackerSection({
  fields,
  onUpdate,
  layout = "panel",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CustomTrackerSectionProps) {
  const heading = layout === "combined" ? `Custom (${fields.length})` : `Custom Tracker (${fields.length})`;
  const emptyText = layout === "combined" ? "No fields tracked" : "No fields tracked - add one above";

  return (
    <div className={sectionPadding(layout)}>
      <div className={headerClass(layout)}>
        <span className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          {heading}
        </span>
        <div className="flex items-center gap-1">
          <TrackerSectionRefresh
            agentType={TRACKER_SECTION_AGENT_TYPES.custom}
            onRerunSingleTracker={onRerunSingleTracker}
            busy={isTrackerRetryBusy}
            title="Re-run custom tracker only"
          />
          <button
            type="button"
            onClick={() => onUpdate(appendTrackerListItem(fields, createManualCustomTrackerField()))}
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/10"
          >
            <Plus size="0.625rem" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>

      <div className={bodyClass(layout, "space-y-1")}>
        {fields.length === 0 ? (
          <p className={emptyClass(layout)}>{emptyText}</p>
        ) : (
          fields.map((field, idx) => (
            <div
              key={field.customFieldId || idx}
              className="group/field flex items-center gap-1 rounded-md border border-[var(--border)]/60 bg-[var(--secondary)]/30 px-1.5 py-1 text-[0.6875rem]"
            >
              <SlidersHorizontal
                size="0.6875rem"
                className="shrink-0 text-[var(--muted-foreground)]"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <InlineEdit
                  value={field.name}
                  onSave={(name) => onUpdate(replaceTrackerListItem(fields, idx, { ...field, name }))}
                  placeholder="Field name"
                  className="font-medium text-[var(--foreground)]"
                  scrollOnHover
                />
              </div>
              <span className="shrink-0 text-[var(--muted-foreground)]/70" aria-hidden="true">
                =
              </span>
              <div className="min-w-0 flex-1">
                <InlineEdit
                  value={field.value}
                  onSave={(value) => onUpdate(replaceTrackerListItem(fields, idx, { ...field, value }))}
                  placeholder="Value"
                  className="text-[var(--foreground)]/85"
                  scrollOnHover
                />
              </div>
              <button
                type="button"
                onClick={() => onUpdate(removeTrackerListItem(fields, idx))}
                title="Remove field"
                aria-label={`Remove ${field.name || "field"}`}
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-60 transition-opacity hover:bg-red-500/15 hover:text-red-400 hover:opacity-100 md:opacity-0 md:group-hover/field:opacity-100 md:focus-visible:opacity-100"
              >
                <X size="0.625rem" aria-hidden="true" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
