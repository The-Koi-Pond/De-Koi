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
import type { TrackerRetryControls } from "../RoleplayHUDTrackerSectionLayout";
import {
  DeferredHUDPanelFallback,
  MOBILE_HUD_BTN,
  WidgetPopover,
  useWidgetPopoverController,
} from "../RoleplayHUDWidgetShell";

const CombinedWorldPanel = lazy(() =>
  import("./CombinedWorldPanel").then((module) => ({ default: module.CombinedWorldPanel })),
);

export interface CombinedWorldWidgetProps extends TrackerRetryControls {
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
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);

  const locationColor = getLocationPinColor(location);
  const dateDisplay = getWorldDateDisplay(date);
  const timeDisplay = getWorldTimeDisplay(time);
  const weatherEmoji = getWeatherEmoji(weather);
  const parsedTemperature = parseTemperatureValue(temperature);
  const temperatureKeywordHint = getTemperatureKeywordHint(temperature);
  const hasTemperatureSignal = parsedTemperature !== null || temperatureKeywordHint !== null;
  const temperatureDisplay = getTemperatureGaugeDisplay(temperature, trackerTemperatureUnit);
  const temperatureColor = getTemperatureColor(temperature);

  const hasParsedTime =
    typeof timeDisplay.hour === "number" &&
    Number.isFinite(timeDisplay.hour) &&
    typeof timeDisplay.minute === "number" &&
    Number.isFinite(timeDisplay.minute);
  const clockHour = hasParsedTime ? timeDisplay.hour! : 12;
  const clockMinute = hasParsedTime ? timeDisplay.minute! : 15;
  const hourAngle = ((clockHour % 12) + clockMinute / 60) * 30;
  const minuteAngle = clockMinute * 6;

  const safePercent = Number.isFinite(temperatureDisplay.percent)
    ? Math.max(0, Math.min(100, temperatureDisplay.percent))
    : 42;
  const stemFillHeight = Math.round((safePercent / 100) * 11 * 10) / 10;
  const stemFillY = Math.round((15 - stemFillHeight) * 10) / 10;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="World State"
        aria-label="World State"
        aria-expanded={open}
        className={cn(
          MOBILE_HUD_BTN,
          "h-8 md:h-10 gap-1.5 px-2",
          open && "border-[var(--primary)]/50 bg-[var(--primary)]/15",
        )}
      >
        <MapPin size="0.8125rem" className={cn("shrink-0", locationColor)} aria-hidden="true" />

        <svg
          data-world-icon="calendar"
          viewBox="0 0 24 24"
          className="h-3.5 w-3.5 shrink-0 text-sky-300"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          aria-hidden="true"
        >
          <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
          <line x1="3" y1="9.5" x2="21" y2="9.5" />
          <line x1="8" y1="2.5" x2="8" y2="6" strokeLinecap="round" />
          <line x1="16" y1="2.5" x2="16" y2="6" strokeLinecap="round" />
          {dateDisplay.kind === "calendar" && (
            <text x="12" y="18" textAnchor="middle" fill="currentColor" stroke="none" fontSize="9.5" fontWeight="700">
              {dateDisplay.day}
            </text>
          )}
        </svg>

        <svg
          data-world-icon="clock"
          viewBox="0 0 24 24"
          className={cn("h-3.5 w-3.5 shrink-0 text-amber-300", !hasParsedTime && "opacity-60")}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <line
            data-clock-hand="hour"
            x1="12"
            y1="12"
            x2="12"
            y2="7"
            transform={`rotate(${hourAngle} 12 12)`}
            strokeWidth="2"
          />
          <line
            data-clock-hand="minute"
            x1="12"
            y1="12"
            x2="12"
            y2="5.5"
            transform={`rotate(${minuteAngle} 12 12)`}
            strokeWidth="1.6"
          />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
        </svg>

        <span aria-hidden="true" className="text-[0.75rem] leading-none">
          {weatherEmoji}
        </span>

        <span className="inline-flex items-center gap-0.5">
          <svg
            data-world-icon="thermometer"
            viewBox="0 0 16 24"
            className={cn("h-3.5 w-2.5 shrink-0", !hasTemperatureSignal && "opacity-45")}
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M6 4a2 2 0 0 1 4 0v10.2a4 4 0 1 1-4 0V4Z"
              stroke="currentColor"
              strokeWidth="1.5"
              className="text-[var(--muted-foreground)]"
            />
            <rect x="6.9" y={stemFillY} width="2.2" height={stemFillHeight} rx="1" fill={temperatureDisplay.color} />
            <circle cx="8" cy="17.8" r="2.6" fill={temperatureDisplay.color} />
          </svg>
          {parsedTemperature !== null && (
            <span className={cn("text-[0.625rem] font-medium leading-none tabular-nums", temperatureColor)}>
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
    </>
  );
}
