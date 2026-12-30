import { ChevronsLeftRight, PanelLeft, PanelRight, Plus, Trash2, X } from "lucide-react";
import type { TrackerPanelSide, TrackerPanelSizeProfile } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import "../styles/sidebar-header.css";

const SIZE_PROFILE_LABELS: Record<TrackerPanelSizeProfile, string> = {
  compact: "Compact",
  standard: "Standard",
  expanded: "Expanded",
};

export function TrackerSidebarHeader({
  trackerPanelSide,
  trackerPanelSizeProfile,
  addMode,
  deleteMode,
  onClose,
  onToggleAddMode,
  onToggleDeleteMode,
  onCycleSizeProfile,
  onSetSide,
}: {
  trackerPanelSide: TrackerPanelSide;
  trackerPanelSizeProfile: TrackerPanelSizeProfile;
  addMode: boolean;
  deleteMode: boolean;
  onClose: () => void;
  onToggleAddMode: () => void;
  onToggleDeleteMode: () => void;
  onCycleSizeProfile: () => void;
  onSetSide: (side: TrackerPanelSide) => void;
}) {
  const isLeft = trackerPanelSide === "left";
  const isRight = trackerPanelSide === "right";
  const sizeLabel = SIZE_PROFILE_LABELS[trackerPanelSizeProfile];

  return (
    <header className={cn("tracker-sidebar-header", isLeft && "flex-row-reverse")}>
      <div
        className={cn(
          "tracker-sidebar-header__control-group",
          isLeft && "tracker-sidebar-header__control-group--reverse",
        )}
      >
        <button
          type="button"
          onClick={onClose}
          title="Close tracker panel"
          aria-label="Close tracker panel"
          className="tracker-sidebar-header__close"
        >
          <X size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={onToggleAddMode}
          title={addMode ? "Exit add mode" : "Add tracker items"}
          aria-label={addMode ? "Exit add mode" : "Add tracker items"}
          aria-pressed={addMode}
          className={cn(
            "tracker-sidebar-header__mode-button",
            addMode ? "tracker-sidebar-header__mode-button--add-active" : "tracker-sidebar-header__mode-button--idle",
          )}
        >
          <Plus size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={onToggleDeleteMode}
          title={deleteMode ? "Exit delete mode" : "Delete tracker items"}
          aria-label={deleteMode ? "Exit delete mode" : "Delete tracker items"}
          aria-pressed={deleteMode}
          className={cn(
            "tracker-sidebar-header__mode-button",
            deleteMode
              ? "tracker-sidebar-header__mode-button--delete-active"
              : "tracker-sidebar-header__mode-button--idle",
          )}
        >
          <Trash2 size="0.6875rem" />
        </button>
      </div>

      <div
        className={cn(
          "tracker-sidebar-header__control-group",
          isLeft && "tracker-sidebar-header__control-group--reverse",
        )}
      >
        <button
          type="button"
          onClick={onCycleSizeProfile}
          title={`Tracker size: ${sizeLabel}`}
          aria-label={`Tracker size: ${sizeLabel}`}
          className="tracker-sidebar-header__size-button"
        >
          <ChevronsLeftRight size="0.75rem" />
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={isRight}
          onClick={() => onSetSide(isRight ? "left" : "right")}
          title={isRight ? "Dock tracker on left" : "Dock tracker on right"}
          aria-label={isRight ? "Dock tracker on left" : "Dock tracker on right"}
          className="tracker-sidebar-header__side-switch"
        >
          <span
            aria-hidden="true"
            className={cn(
              "tracker-sidebar-header__side-switch-knob",
              isRight
                ? "tracker-sidebar-header__side-switch-knob--right"
                : "tracker-sidebar-header__side-switch-knob--left",
            )}
          />
          <PanelLeft
            size="0.6875rem"
            aria-hidden="true"
            className={cn("tracker-sidebar-header__side-icon", !isRight && "tracker-sidebar-header__side-icon--active")}
          />
          <PanelRight
            size="0.6875rem"
            aria-hidden="true"
            className={cn("tracker-sidebar-header__side-icon", isRight && "tracker-sidebar-header__side-icon--active")}
          />
        </button>
      </div>

      <div aria-hidden="true" className="tracker-sidebar-header__rule" />
    </header>
  );
}
