import { Calendar, Clock, MapPin, Thermometer, X } from "lucide-react";
import {
  TRACKER_SECTION_AGENT_TYPES,
  getLocationPinColor,
  getTemperatureColor,
  getWeatherEmoji,
} from "../../../../runtime/world-state/index";
import { TrackerSectionRefresh, WorldFieldRow } from "../RoleplayHUDPanelPrimitives";

export interface CombinedWorldPanelProps {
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
  onRerunSingleTracker?: (agentType: string) => void;
  isTrackerRetryBusy?: boolean;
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
  const locationColor = getLocationPinColor(location);
  const temperatureColor = getTemperatureColor(temperature);
  const weatherEmoji = getWeatherEmoji(weather);

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/60 px-3 py-2">
        <span className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          World State
        </span>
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
            className="rounded p-0.5 text-[var(--muted-foreground)]/60 transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-[var(--border)]/40">
        <WorldFieldRow
          icon={<MapPin size="0.8125rem" className={locationColor} aria-hidden="true" />}
          label="Location"
          value={location}
          onSave={onSaveLocation}
          accent={locationColor}
        />
        <WorldFieldRow
          icon={<Calendar size="0.8125rem" className="text-sky-400" aria-hidden="true" />}
          label="Date"
          value={date}
          onSave={onSaveDate}
          accent="text-sky-300"
        />
        <WorldFieldRow
          icon={<Clock size="0.8125rem" className="text-amber-400" aria-hidden="true" />}
          label="Time"
          value={time}
          onSave={onSaveTime}
          accent="text-amber-300"
        />
        <WorldFieldRow
          icon={
            <span className="text-xs leading-none" aria-hidden="true">
              {weatherEmoji}
            </span>
          }
          label="Weather"
          value={weather}
          onSave={onSaveWeather}
          accent="text-cyan-300"
        />
        <WorldFieldRow
          icon={<Thermometer size="0.8125rem" className={temperatureColor} aria-hidden="true" />}
          label="Temperature"
          value={temperature}
          onSave={onSaveTemperature}
          accent={temperatureColor}
        />
      </div>
    </div>
  );
}
