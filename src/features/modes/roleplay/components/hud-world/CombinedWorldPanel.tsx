import { Calendar, Clock, MapPin, Thermometer, X } from "lucide-react";
import {
  TRACKER_SECTION_AGENT_TYPES,
  getLocationPinColor,
  getTemperatureColor,
  getWeatherEmoji,
} from "../../../../runtime/world-state/index";
import { TrackerSectionRefresh, WorldFieldRow } from "../RoleplayHUDPanelPrimitives";
import type { TrackerRetryControls } from "../RoleplayHUDTrackerSectionLayout";

export interface CombinedWorldPanelProps extends TrackerRetryControls {
  location: string;
  date: string;
  time: string;
  weather: string;
  temperature: string;
  onSaveLocation: (value: string) => void;
  onSaveDate: (value: string) => void;
  onSaveTime: (value: string) => void;
  onSaveWeather: (value: string) => void;
  onSaveTemperature: (value: string) => void;
  onClose: () => void;
}

export function CombinedWorldPanel({
  location,
  date,
  time,
  weather,
  temperature,
  onSaveLocation,
  onSaveDate,
  onSaveTime,
  onSaveWeather,
  onSaveTemperature,
  onClose,
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CombinedWorldPanelProps) {
  return (
    <div className="flex flex-col text-[var(--popover-foreground)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5">
        <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">World State</span>
        <div className="flex items-center gap-1">
          <TrackerSectionRefresh
            agentType={TRACKER_SECTION_AGENT_TYPES.world}
            onRerunSingleTracker={onRerunSingleTracker}
            busy={isTrackerRetryBusy}
            title="Re-run world state tracker"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-[var(--border)] px-2.5 py-1">
        <WorldFieldRow
          icon={<MapPin size="0.8125rem" aria-hidden="true" />}
          label="Location"
          value={location}
          onSave={onSaveLocation}
          accent={getLocationPinColor(location)}
        />
        <WorldFieldRow
          icon={<Calendar size="0.8125rem" aria-hidden="true" />}
          label="Date"
          value={date}
          onSave={onSaveDate}
          accent="text-sky-300"
        />
        <WorldFieldRow
          icon={<Clock size="0.8125rem" aria-hidden="true" />}
          label="Time"
          value={time}
          onSave={onSaveTime}
          accent="text-amber-300"
        />
        <WorldFieldRow
          icon={<span aria-hidden="true">{getWeatherEmoji(weather)}</span>}
          label="Weather"
          value={weather}
          onSave={onSaveWeather}
          accent="text-cyan-300"
        />
        <WorldFieldRow
          icon={<Thermometer size="0.8125rem" aria-hidden="true" />}
          label="Temperature"
          value={temperature}
          onSave={onSaveTemperature}
          accent={getTemperatureColor(temperature)}
        />
      </div>
    </div>
  );
}
