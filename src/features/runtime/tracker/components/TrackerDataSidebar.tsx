import { useEffect, useState } from "react";
import { TRACKER_PANEL_SIZE_PROFILES } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { useTrackerPanelModel } from "../hooks/use-tracker-panel-model";
import { EmptySection } from "./tracker-data-sidebar.controls";
import { TrackerSectionList } from "./TrackerSectionList";
import { TrackerSidebarHeader } from "./TrackerSidebarHeader";
import { TrackerSkeleton } from "./TrackerSkeleton";

export function TrackerDataSidebar({ fillHeight = false }: { fillHeight?: boolean }) {
  const model = useTrackerPanelModel();
  const [addMode, setAddMode] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);

  useEffect(() => {
    setAddMode(false);
    setDeleteMode(false);
  }, [model.activeChatId]);

  const handleToggleAddMode = () => {
    setAddMode((prev) => {
      const next = !prev;
      if (next) setDeleteMode(false);
      return next;
    });
  };

  const handleToggleDeleteMode = () => {
    setDeleteMode((prev) => {
      const next = !prev;
      if (next) setAddMode(false);
      return next;
    });
  };

  const handleCycleSizeProfile = () => {
    const currentIndex = TRACKER_PANEL_SIZE_PROFILES.indexOf(model.trackerPanelSizeProfile);
    const nextProfile =
      TRACKER_PANEL_SIZE_PROFILES[(currentIndex + 1) % TRACKER_PANEL_SIZE_PROFILES.length] ??
      TRACKER_PANEL_SIZE_PROFILES[0];
    model.setTrackerPanelSizeProfile(nextProfile);
  };

  return (
    <section
      data-component="TrackerDataSidebar"
      data-tracker-size-profile={model.trackerPanelSizeProfile}
      aria-label="Tracker data"
      className={cn(
        "@container relative flex min-w-0 flex-col bg-[var(--card)] text-[var(--foreground)]",
        fillHeight && "h-full min-h-0",
      )}
    >
      <TrackerSidebarHeader
        trackerPanelSide={model.trackerPanelSide}
        trackerPanelSizeProfile={model.trackerPanelSizeProfile}
        addMode={addMode}
        deleteMode={deleteMode}
        onClose={() => model.setTrackerPanelOpen(false)}
        onToggleAddMode={handleToggleAddMode}
        onToggleDeleteMode={handleToggleDeleteMode}
        onCycleSizeProfile={handleCycleSizeProfile}
        onSetSide={model.setTrackerPanelSide}
      />

      <div className={cn("min-w-0", fillHeight && "min-h-0 flex-1 overflow-y-auto")}>
        {!model.activeChatId ? (
          <div className="p-2">
            <EmptySection text="Select a chat to view tracker data." />
          </div>
        ) : model.orderedTrackerSections.length === 0 ? (
          <div className="p-2">
            <EmptySection text="No enabled tracker panels." />
          </div>
        ) : model.isLoadingTrackerState && !model.gameState ? (
          <TrackerSkeleton />
        ) : !model.showTrackerSections ? (
          <div className="p-2">
            <EmptySection text="No tracker data yet." />
          </div>
        ) : (
          <TrackerSectionList model={model} addMode={addMode} deleteMode={deleteMode} />
        )}
      </div>
    </section>
  );
}
