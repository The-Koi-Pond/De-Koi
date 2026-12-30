import type { ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { CustomTrackerField } from "../../../../engine/contracts/types/tracker-state";
import type { TrackerPanelSizeProfile } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import {
  appendTrackerListItem,
  createManualCustomTrackerField,
  removeTrackerListItem,
  replaceTrackerListItem,
} from "../../world-state/index";
import { AddRowButton, EmptySection, InlineAddRow, InlineEdit, SectionHeader } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";

function isShortCustomField(field: CustomTrackerField) {
  return field.name.trim().length <= 24 && field.value.trim().length <= 36;
}

export function CustomTrackerPanel({
  fields,
  sizeProfile,
  onUpdateFields,
  addMode = false,
  deleteMode = false,
  action,
  collapsed = false,
  onToggleCollapsed,
}: {
  fields: CustomTrackerField[];
  sizeProfile: TrackerPanelSizeProfile;
  onUpdateFields?: (fields: CustomTrackerField[]) => void;
  addMode?: boolean;
  deleteMode?: boolean;
  action?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const handleAddField = onUpdateFields
    ? () => onUpdateFields(appendTrackerListItem(fields, createManualCustomTrackerField()))
    : undefined;
  const useTwoColumns = sizeProfile !== "compact" && fields.length >= 4 && fields.every(isShortCustomField);
  const addAction =
    addMode && handleAddField ? <AddRowButton label="Add custom field" onClick={handleAddField} /> : undefined;

  return (
    <div className="relative border-b border-[var(--border)]">
      <SectionHeader
        icon={<SlidersHorizontal size="0.6875rem" />}
        title="Custom Stats"
        badge={fields.length > 0 ? fields.length : undefined}
        action={action}
        addAction={addAction}
        collapsed={collapsed}
        onToggle={onToggleCollapsed}
      />

      {!collapsed && (
        <div className="px-1 py-1">
          {fields.length === 0 ? (
            addMode && handleAddField ? (
              <InlineAddRow label="Add custom field" onClick={handleAddField} />
            ) : (
              <EmptySection text="No custom fields tracked." />
            )
          ) : (
            <>
              <div className={cn("grid grid-cols-1 gap-1", useTwoColumns && "@min-[300px]:grid-cols-2")}>
                {fields.map((field, index) => {
                  const key = field.customFieldId || `${field.name}-${index}`;
                  const removeLabel = `Remove ${visibleText(field.name, "field")}`;

                  return (
                    <div
                      key={key}
                      className={cn(
                        "grid min-w-0 items-center gap-1 rounded-sm border border-[var(--border)]/60 bg-[var(--card)]/70 px-1.5 py-0.5",
                        deleteMode && onUpdateFields
                          ? "grid-cols-[minmax(3rem,0.44fr)_minmax(0,1fr)_1rem]"
                          : "grid-cols-[minmax(3rem,0.44fr)_minmax(0,1fr)]",
                      )}
                    >
                      {onUpdateFields ? (
                        <InlineEdit
                          value={field.name}
                          onSave={(name) =>
                            onUpdateFields(
                              replaceTrackerListItem(fields, index, {
                                ...field,
                                name: name || "Field",
                              }),
                            )
                          }
                          placeholder="Field"
                          title={visibleText(field.name, "Field")}
                          showEditHint={false}
                          className="w-full min-w-0 px-0.5 py-0 text-[0.625rem] font-semibold leading-4 text-[var(--muted-foreground)]"
                        />
                      ) : (
                        <span className="truncate text-[0.625rem] font-semibold leading-4 text-[var(--muted-foreground)]">
                          {visibleText(field.name, "Field")}
                        </span>
                      )}

                      {onUpdateFields ? (
                        <InlineEdit
                          value={field.value}
                          onSave={(value) =>
                            onUpdateFields(
                              replaceTrackerListItem(fields, index, {
                                ...field,
                                value,
                              }),
                            )
                          }
                          placeholder="Value"
                          title={visibleText(field.value, "Value")}
                          previewLineCount={2}
                          showEditHint={false}
                          className="w-full min-w-0 px-0.5 py-0 text-[0.6875rem] leading-4 text-[var(--foreground)]"
                        />
                      ) : (
                        <span className="min-w-0 break-words text-[0.6875rem] leading-4 text-[var(--foreground)]">
                          {visibleText(field.value, "")}
                        </span>
                      )}

                      {deleteMode && onUpdateFields && (
                        <button
                          type="button"
                          onClick={() => onUpdateFields(removeTrackerListItem(fields, index))}
                          title={removeLabel}
                          aria-label={removeLabel}
                          className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/14 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)]"
                        >
                          <X size="0.625rem" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {addMode && handleAddField && (
                <div className="mt-1">
                  <InlineAddRow label="Add custom field" onClick={handleAddField} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
