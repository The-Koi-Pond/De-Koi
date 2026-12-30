import type { ReactNode } from "react";
import { cn } from "../../../../shared/lib/utils";
import { getOppositeTrackerProfileSide, type TrackerProfileSide } from "../lib/tracker-profile-layout";
import { FittedText, InlineEdit } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";

export const TRACKER_PROFILE_NAMEPLATE_ICON_BUTTON_CLASS = "tracker-profile-nameplate-icon-button";
export const TRACKER_PROFILE_NAMEPLATE_ICON_BUTTON_ACTIVE_CLASS = "tracker-profile-nameplate-icon-button--active";
export const TRACKER_PROFILE_NAMEPLATE_HEADER_BUTTON_CLASS = "tracker-profile-nameplate-header-button";

export interface TrackerProfileNameplateProps {
  value: string | null | undefined;
  placeholder?: string;
  onSave?: (value: string) => void;
  primaryControl?: ReactNode;
  primaryControlSide?: TrackerProfileSide;
  secondaryControls?: ReactNode;
  secondaryControlsSide?: TrackerProfileSide;
  className?: string;
}

function NameplateClasp({ side, hasControl }: { side: TrackerProfileSide; hasControl: boolean }) {
  const positionClass = hasControl
    ? side === "left"
      ? "tracker-profile-nameplate-clasp--control-left"
      : "tracker-profile-nameplate-clasp--control-right"
    : side === "left"
      ? "tracker-profile-nameplate-clasp--ornament-left"
      : "tracker-profile-nameplate-clasp--ornament-right";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "tracker-profile-nameplate-clasp",
        positionClass,
        hasControl ? "tracker-profile-nameplate-clasp--control" : "tracker-profile-nameplate-clasp--ornament",
      )}
    >
      <span className="tracker-profile-nameplate-clasp-top-stroke" />
      <span className="tracker-profile-nameplate-clasp-diamond" />
      <span className="tracker-profile-nameplate-clasp-center" />
      <span className="tracker-profile-nameplate-clasp-bottom-stroke" />
    </span>
  );
}

export function TrackerProfileNameplate({
  value,
  placeholder = "Profile",
  onSave,
  primaryControl,
  primaryControlSide = "left",
  secondaryControls,
  secondaryControlsSide,
  className,
}: TrackerProfileNameplateProps) {
  const resolvedSecondarySide = secondaryControlsSide ?? getOppositeTrackerProfileSide(primaryControlSide);
  const hasPrimary = !!primaryControl;
  const hasSecondary = !!secondaryControls;
  const hasLeftControl =
    (hasPrimary && primaryControlSide === "left") || (hasSecondary && resolvedSecondarySide === "left");
  const hasRightControl =
    (hasPrimary && primaryControlSide === "right") || (hasSecondary && resolvedSecondarySide === "right");

  return (
    <div className={cn("tracker-profile-nameplate", className)}>
      <div aria-hidden="true" className="tracker-profile-nameplate-top-aura" />
      <div aria-hidden="true" className="tracker-profile-nameplate-top-glint" />
      <div aria-hidden="true" className="tracker-profile-nameplate-join" />
      <div aria-hidden="true" className="tracker-profile-nameplate-name-halo" />

      <div
        aria-hidden="true"
        className={cn(
          "tracker-profile-nameplate-name-accent",
          hasLeftControl || hasRightControl
            ? "tracker-profile-nameplate-name-accent--reserved"
            : "tracker-profile-nameplate-name-accent--open",
        )}
      >
        <span className="tracker-profile-nameplate-name-accent-bar" />
        <span />
        <span className="tracker-profile-nameplate-name-accent-bar" />
      </div>

      <NameplateClasp side="left" hasControl={hasLeftControl} />
      <NameplateClasp side="right" hasControl={hasRightControl} />

      {hasPrimary && (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "tracker-profile-nameplate-primary-wash",
              primaryControlSide === "left"
                ? "tracker-profile-nameplate-primary-wash--left"
                : "tracker-profile-nameplate-primary-wash--right",
            )}
          />
          <div
            className={cn(
              "tracker-profile-nameplate-primary-slot",
              primaryControlSide === "left" ? "left-1" : "right-1",
            )}
          >
            {primaryControl}
          </div>
        </>
      )}

      {hasSecondary && (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "tracker-profile-nameplate-secondary-wash",
              resolvedSecondarySide === "left"
                ? "tracker-profile-nameplate-secondary-wash--left"
                : "tracker-profile-nameplate-secondary-wash--right",
            )}
          />
          <div
            className={cn(
              "tracker-profile-nameplate-secondary-controls",
              resolvedSecondarySide === "left" ? "left-1" : "right-1",
            )}
          >
            {secondaryControls}
          </div>
        </>
      )}

      <div
        className={cn(
          "relative z-[1] flex min-w-0 max-w-full items-center justify-center",
          hasLeftControl && hasRightControl
            ? "px-7"
            : hasLeftControl
              ? "pl-7 pr-4"
              : hasRightControl
                ? "pl-4 pr-7"
                : "px-4",
        )}
      >
        {onSave ? (
          <InlineEdit
            value={value}
            placeholder={placeholder}
            onSave={onSave}
            fitPreview
            fitAlign="center"
            fitMinScale={0.68}
            showEditHint={false}
            className="tracker-profile-nameplate-edit"
            inputClassName="text-center"
          />
        ) : (
          <FittedText align="center" minScale={0.68} className="tracker-profile-nameplate-preview">
            {visibleText(value, placeholder)}
          </FittedText>
        )}
      </div>
    </div>
  );
}
