import { X } from "lucide-react";
import type { CharacterStat } from "../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../shared/lib/utils";
import { createManualCharacterStat, getTrackerStatPercent } from "../../world-state/index";
import {
  TRACKER_BAR,
  TRACKER_TEXT_MICRO,
  type TrackerStatDensity,
  type TrackerStatDisplayScale,
} from "./tracker-data-sidebar.constants";
import { EmptySection, InlineAddRow, InlineEdit, InlineNumber } from "./tracker-data-sidebar.controls";
import { visibleText } from "./tracker-display.helpers";
import { getTrackerStatDisplayScale } from "./tracker-stat-layout";
import "../styles/profile-stats.css";

type TrackerStatVisualTone = "plain" | "instrument";

export interface StatListProps {
  stats: CharacterStat[];
  onChange?: (stats: CharacterStat[]) => void;
  onAdd?: () => void;
  addMode?: boolean;
  deleteMode?: boolean;
  density?: TrackerStatDensity;
  displayScale?: TrackerStatDisplayScale;
  fillAvailable?: boolean;
  visualTone?: TrackerStatVisualTone;
  wideColumns?: boolean;
  showEmpty?: boolean;
  emptyText?: string;
  className?: string;
}

function getRowPaddingClass(
  density: TrackerStatDensity,
  visualTone: TrackerStatVisualTone,
  displayScale: TrackerStatDisplayScale,
) {
  if (visualTone === "instrument") {
    if (density === "tight") return "px-1 py-0.5";
    if (density === "compact") return "px-1.5 py-0.5";
    if (displayScale === "spacious") return "px-2 py-1.5";
    if (displayScale === "roomy") return "px-1.5 py-1";
    return "px-1.5 py-1";
  }
  if (density === "tight") return "py-px";
  if (density === "compact") return "py-0.5";
  return "py-0.5";
}

function getTrackHeightClass(density: TrackerStatDensity, displayScale: TrackerStatDisplayScale) {
  if (density === "tight") return "h-[2px] rounded-[1px]";
  if (displayScale === "spacious") return "h-[4px] rounded-[2px]";
  return TRACKER_BAR;
}

function StatBar({
  stat,
  onUpdate,
  onRemove,
  deleteMode,
  density,
  displayScale,
  visualTone,
}: {
  stat: CharacterStat;
  onUpdate?: (stat: CharacterStat) => void;
  onRemove?: () => void;
  deleteMode: boolean;
  density: TrackerStatDensity;
  displayScale: TrackerStatDisplayScale;
  visualTone: TrackerStatVisualTone;
}) {
  const isInstrument = visualTone === "instrument";
  const percent = getTrackerStatPercent(stat);
  const statLabel = visibleText(stat.name, "Stat");
  const removeLabel = `Remove ${statLabel}`;
  const customColor = stat.color?.trim();

  return (
    <div
      className={cn(
        "min-w-0",
        isInstrument && "tracker-stat-row--instrument",
        getRowPaddingClass(density, visualTone, displayScale),
      )}
    >
      <div className="relative z-[1] flex min-w-0 items-center justify-between gap-1">
        <InlineEdit
          value={stat.name}
          onSave={onUpdate ? (name) => onUpdate({ ...stat, name: name || "Stat" }) : undefined}
          placeholder="Stat"
          title={statLabel}
          scrollOnHover
          showEditHint={false}
          className={cn(
            "min-w-0 flex-1 px-0.5 py-0 font-medium text-[color:var(--tracker-profile-text,var(--foreground))]",
            density === "tight" ? "h-3.5 text-[0.5625rem] leading-[0.875rem]" : cn("h-4", TRACKER_TEXT_MICRO),
          )}
        />
        <div
          className={cn("flex shrink-0 items-center gap-0.5", isInstrument && "tracker-stat-value-group--instrument")}
        >
          <div className="flex items-center tabular-nums">
            <InlineNumber
              value={stat.value}
              onChange={onUpdate ? (value) => onUpdate({ ...stat, value }) : undefined}
              title={`${statLabel} value`}
              ariaLabel={`${statLabel} value`}
              className={cn(
                "px-0 text-right",
                density === "tight" ? "text-[0.5625rem] leading-[0.875rem]" : TRACKER_TEXT_MICRO,
              )}
            />
            <span className={cn("tracker-stat-value-separator", TRACKER_TEXT_MICRO)}>/</span>
            <InlineNumber
              value={stat.max}
              onChange={onUpdate ? (max) => onUpdate({ ...stat, max }) : undefined}
              min={0}
              title={`${statLabel} max`}
              ariaLabel={`${statLabel} max`}
              className={cn(
                "px-0 text-left",
                density === "tight" ? "text-[0.5625rem] leading-[0.875rem]" : TRACKER_TEXT_MICRO,
              )}
            />
          </div>
          {deleteMode && (
            <button
              type="button"
              onClick={onRemove}
              disabled={!onRemove}
              title={removeLabel}
              aria-label={removeLabel}
              className="tracker-stat-remove-button"
            >
              <X size="0.625rem" />
            </button>
          )}
        </div>
      </div>

      <div
        className={cn(
          "relative z-[1] mt-0.5 w-full",
          getTrackHeightClass(density, displayScale),
          isInstrument ? "tracker-stat-track--instrument" : "tracker-stat-track--plain",
        )}
      >
        <div
          className={cn(
            "tracker-stat-fill",
            isInstrument ? "tracker-stat-fill--instrument" : "tracker-stat-fill--plain",
          )}
          style={{
            transform: `scaleX(${percent / 100})`,
            ...(customColor && customColor !== "var(--primary)" ? { backgroundColor: customColor } : {}),
          }}
        />
      </div>
    </div>
  );
}

function StatBarGhost({
  visualTone,
  density,
  displayScale,
}: {
  visualTone: TrackerStatVisualTone;
  density: TrackerStatDensity;
  displayScale: TrackerStatDisplayScale;
}) {
  const isInstrument = visualTone === "instrument";
  return (
    <div
      aria-hidden="true"
      className={cn("tracker-stat-ghost-card", getRowPaddingClass(density, "instrument", displayScale))}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="tracker-stat-ghost-name" />
        <span className="tracker-stat-ghost-number" />
      </div>
      <div
        className={cn(
          "mt-1 w-full",
          getTrackHeightClass(density, displayScale),
          isInstrument ? "tracker-stat-track--ghost-instrument" : "tracker-stat-track--ghost-plain",
        )}
      >
        <div className="tracker-stat-ghost-fill" />
      </div>
    </div>
  );
}

export function StatList({
  stats,
  onChange,
  onAdd,
  addMode = false,
  deleteMode = false,
  density = "normal",
  displayScale,
  fillAvailable = false,
  visualTone = "plain",
  wideColumns = false,
  showEmpty = true,
  emptyText = "No stats tracked.",
  className,
}: StatListProps) {
  const canAdd = addMode && !!(onAdd || onChange);
  const resolvedDisplayScale = displayScale ?? getTrackerStatDisplayScale(stats.length, density, fillAvailable, canAdd);
  const handleAdd = () => {
    if (onAdd) {
      onAdd();
      return;
    }
    onChange?.([...stats, createManualCharacterStat()]);
  };

  if (stats.length === 0) {
    if (canAdd) {
      return (
        <div className={cn("min-w-0", className)}>
          <InlineAddRow label="Add stat" onClick={handleAdd} />
        </div>
      );
    }
    return showEmpty ? <EmptySection text={emptyText} className={className} /> : null;
  }

  const showGhost = wideColumns && stats.length % 2 === 1 && !canAdd;
  const gapClass = density === "tight" ? "gap-0.5" : density === "compact" ? "gap-1" : "gap-1";

  return (
    <div
      className={cn(
        "min-w-0",
        wideColumns ? cn("grid grid-cols-1 @min-[240px]:grid-cols-2", gapClass) : cn("flex flex-col", gapClass),
        className,
      )}
    >
      {stats.map((stat, index) => (
        <StatBar
          key={stat.statId || `${stat.name}-${index}`}
          stat={stat}
          onUpdate={
            onChange
              ? (nextStat) => onChange(stats.map((item, itemIndex) => (itemIndex === index ? nextStat : item)))
              : undefined
          }
          onRemove={onChange ? () => onChange(stats.filter((_, itemIndex) => itemIndex !== index)) : undefined}
          deleteMode={deleteMode}
          density={density}
          displayScale={resolvedDisplayScale}
          visualTone={visualTone}
        />
      ))}
      {showGhost && <StatBarGhost visualTone={visualTone} density={density} displayScale={resolvedDisplayScale} />}
      {canAdd && (
        <InlineAddRow
          label="Add stat"
          onClick={handleAdd}
          className={wideColumns && stats.length % 2 === 0 ? "col-span-full" : undefined}
        />
      )}
    </div>
  );
}
