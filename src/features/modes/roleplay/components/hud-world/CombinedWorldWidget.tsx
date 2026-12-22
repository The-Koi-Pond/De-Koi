import { Suspense, lazy } from "react";
import { MapPin } from "lucide-react";
import { cn } from "../../../../../shared/lib/utils";
import type { HudPosition, TrackerTemperatureUnit } from "../../../../../shared/stores/ui.store";
import {
  getLocationPinColor,
  getTemperatureColor,
  getTemperatureGaugeDisplay,
  getTemperatureKeywordHint,
  getWeatherEmoji,
  getWorldDateDisplay,
  getWorldTimeDisplay,
  parseTemperatureValue,
} from "../../../../runtime/world-state/index";
import { DeferredHUDPanelFallback, WidgetPopover, useWidgetPopoverController } from "../RoleplayHUDWidgetShell";

const CombinedWorldPanel = lazy(async () =>
  import("./CombinedWorldPanel").then((module) => ({ default: module.CombinedWorldPanel })),
);

export interface CombinedWorldWidgetProps {
  location: string;
  date: string;
  time: string;
  weather: string;
  temperature: string;
  trackerTemperatureUnit?: TrackerTemperatureUnit;
  onSaveLocation: (value: string) => void;
  onSaveDate: (value: string) => void;
  onSaveTime: (value: string) => void;
  onSaveWeather: (value: string) => void;
  onSaveTemperature: (value: string) => void;
  layout?: HudPosition;
  onRerunSingleTracker?: (agentType: string) => void;
  isTrackerRetryBusy?: boolean;
}

function WorldCalendarIcon({ day }: { day: string | null }) {
  return (
    <svg
      data-world-icon="calendar"
      viewBox="0 0 20 20"
      className="h-3.5 w-3.5 shrink-0 text-sky-300/85"
      fill="none"
      aria-hidden="true"
    >
      <rect x="2.5" y="4" width="15" height="13.5" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2.5 8H17.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.5 2.5V5.2M13.5 2.5V5.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      {day !== null && (
        <text
          x="10"
          y="15.1"
          textAnchor="middle"
          fontSize="7.5"
          fontWeight="700"
          fill="currentColor"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {day}
        </text>
      )}
    </svg>
  );
}

function WorldClockIcon({ hour, minute }: { hour: number | null; minute: number | null }) {
  const hasParsedTime = hour !== null && minute !== null;
  const clockHour = hasParsedTime ? hour : 12;
  const clockMinute = hasParsedTime ? minute : 15;
  const hourAngle = ((clockHour % 12) + clockMinute / 60) * 30;
  const minuteAngle = clockMinute * 6;

  return (
    <svg
      data-world-icon="clock"
      viewBox="0 0 24 24"
      className={cn("h-3.5 w-3.5 shrink-0 text-amber-300/85", !hasParsedTime && "opacity-60")}
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.7" />
      <line
        data-clock-hand="hour"
        x1="12"
        y1="12"
        x2="12"
        y2="7.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        transform={`rotate(${hourAngle} 12 12)`}
      />
      <line
        data-clock-hand="minute"
        x1="12"
        y1="12"
        x2="12"
        y2="5.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        transform={`rotate(${minuteAngle} 12 12)`}
      />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" />
    </svg>
  );
}

function WorldThermometerIcon({ percent, color, dimmed }: { percent: number; color: string; dimmed: boolean }) {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const fillHeight = Math.max(1, (clamped / 100) * 9.5);
  const fillY = 12.5 - fillHeight;

  return (
    <svg
      data-world-icon="thermometer"
      viewBox="0 0 12 20"
      className={cn("h-3.5 w-2.5 shrink-0 text-[var(--muted-foreground)]/80", dimmed && "opacity-45")}
      fill="none"
      aria-hidden="true"
    >
      <path d="M4.2 3.2a1.8 1.8 0 0 1 3.6 0v8.45a3.3 3.3 0 1 1-3.6 0V3.2Z" stroke="currentColor" strokeWidth="1.25" />
      <rect x="5.1" y={fillY} width="1.8" height={fillHeight + 1.5} rx="0.9" fill={color} />
      <circle cx="6" cy="14.7" r="2.1" fill={color} />
    </svg>
  );
}

export function CombinedWorldWidget({
  location,
  date,
  time,
  weather,
  temperature,
  trackerTemperatureUnit = "celsius",
  onSaveLocation,
  onSaveDate,
  onSaveTime,
  onSaveWeather,
  onSaveTemperature,
  layout = "top",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CombinedWorldWidgetProps) {
  const { buttonRef, close, open, placement, toggle } = useWidgetPopoverController(layout);
  const locationColor = getLocationPinColor(location);
  const dateDisplay = getWorldDateDisplay(date);
  const parsedDay = dateDisplay.kind === "calendar" ? dateDisplay.day : null;
  const timeDisplay = getWorldTimeDisplay(time);
  const weatherEmoji = getWeatherEmoji(weather);
  const parsedTemperature = parseTemperatureValue(temperature);
  const hasTemperatureHint = parsedTemperature !== null || getTemperatureKeywordHint(temperature) !== null;
  const temperatureDisplay = getTemperatureGaugeDisplay(temperature, trackerTemperatureUnit);
  const temperatureColor = getTemperatureColor(temperature);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="World State"
        aria-label="World State"
        aria-expanded={open}
        className={cn(
          "flex h-10 max-md:h-auto items-center gap-1.5 rounded-xl max-md:rounded-lg border border-[var(--border)] bg-[var(--card)]/80 px-2.5 max-md:px-2 py-1.5 backdrop-blur-md transition-all hover:bg-[var(--card)] dark:border-foreground/15 dark:bg-black/40 dark:hover:bg-black/60 cursor-pointer select-none",
        )}
      >
        <MapPin size="0.875rem" className={cn("shrink-0", locationColor)} aria-hidden="true" />
        <WorldCalendarIcon day={parsedDay} />
        <WorldClockIcon hour={timeDisplay.hour} minute={timeDisplay.minute} />
        <span className="text-xs leading-none shrink-0" aria-hidden="true">
          {weatherEmoji}
        </span>
        <span className="flex items-center gap-0.5 shrink-0">
          <WorldThermometerIcon
            percent={temperatureDisplay.percent}
            color={temperatureDisplay.color}
            dimmed={!hasTemperatureHint}
          />
          {parsedTemperature !== null && (
            <span className={cn("text-[0.625rem] font-semibold tabular-nums leading-none", temperatureColor)}>
              {temperatureDisplay.label}
            </span>
          )}
        </span>
      </button>

      <WidgetPopover open={open} onClose={close} anchorRef={buttonRef} placement={placement} className="w-72">
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading world state…" />}>
          <CombinedWorldPanel
            location={location}
            date={date}
            time={time}
            weather={weather}
            temperature={temperature}
            onSaveLocation={onSaveLocation}
            onSaveDate={onSaveDate}
            onSaveTime={onSaveTime}
            onSaveWeather={onSaveWeather}
            onSaveTemperature={onSaveTemperature}
            onClose={close}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </div>
  );
}
