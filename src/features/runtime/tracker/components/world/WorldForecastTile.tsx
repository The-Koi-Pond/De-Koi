import { cn } from "../../../../../shared/lib/utils";
import type { TrackerPanelSizeProfile, TrackerTemperatureUnit } from "../../../../../shared/stores/ui.store";
import { FittedText } from "../tracker-data-sidebar.controls";
import { visibleText } from "../tracker-display.helpers";
import { WorldRenderedEdit, WorldTileShell } from "../WorldEditableTile";
import {
  getTemperatureGaugeDisplay,
  getTemperatureKeywordHint,
  getWeatherEmoji,
  parseTemperatureValue,
} from "./world-helpers";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function WorldThermometerGauge({
  percent,
  color,
  dimmed,
  layout,
}: {
  percent: number;
  color: string;
  dimmed: boolean;
  layout: "compact" | "expanded";
}) {
  const safePercent = clampPercent(percent);
  const isCompact = layout === "compact";
  const svgWidth = isCompact ? 10 : 12;
  const svgHeight = isCompact ? 20 : 24;
  const tubeX = isCompact ? 3.5 : 4.25;
  const tubeTop = 2;
  const tubeWidth = isCompact ? 3 : 3.5;
  const tubeHeight = isCompact ? 11 : 14;
  const fillHeight = Number(((safePercent / 100) * tubeHeight).toFixed(2));
  const fillY = Number((tubeTop + (tubeHeight - fillHeight)).toFixed(2));
  const bulbCx = svgWidth / 2;
  const bulbCy = isCompact ? 16 : 19.5;
  const bulbOuterR = isCompact ? 3.2 : 3.7;
  const bulbInnerR = isCompact ? 2.1 : 2.5;

  return (
    <svg
      width={svgWidth}
      height={svgHeight}
      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
      aria-hidden="true"
      data-gauge-layout={layout}
      data-gauge-dimmed={dimmed ? "true" : "false"}
      className={cn("shrink-0 transition-opacity duration-150", dimmed ? "opacity-40" : "opacity-95")}
    >
      <rect
        x={tubeX}
        y={tubeTop}
        width={tubeWidth}
        height={tubeHeight + 2}
        rx={tubeWidth / 2}
        fill="color-mix(in srgb, var(--background) 65%, transparent)"
        stroke="color-mix(in srgb, var(--border) 75%, transparent)"
        strokeWidth="0.9"
      />
      <circle
        cx={bulbCx}
        cy={bulbCy}
        r={bulbOuterR}
        fill="color-mix(in srgb, var(--background) 70%, transparent)"
        stroke="color-mix(in srgb, var(--border) 75%, transparent)"
        strokeWidth="0.9"
      />
      <rect
        x={Number((tubeX + 0.6).toFixed(2))}
        y={fillY}
        width={Number((tubeWidth - 1.2).toFixed(2))}
        height={Number((fillHeight + 1.5).toFixed(2))}
        rx={Number(((tubeWidth - 1.2) / 2).toFixed(2))}
        fill={color}
      />
      <circle cx={bulbCx} cy={bulbCy} r={bulbInnerR} fill={color} />
    </svg>
  );
}

export function WorldForecastTile({
  weather,
  temperature,
  trackerPanelSizeProfile,
  trackerTemperatureUnit,
  onSaveWeather,
  onSaveTemperature,
}: {
  weather: string | null | undefined;
  temperature: string | null | undefined;
  trackerPanelSizeProfile: TrackerPanelSizeProfile;
  trackerTemperatureUnit: TrackerTemperatureUnit;
  onSaveWeather?: (value: string) => void;
  onSaveTemperature?: (value: string) => void;
}) {
  const weatherTrimmed = (weather ?? "").trim();
  const hasWeather = weatherTrimmed.length > 0;
  const weatherLabel = visibleText(weather, "Set weather");
  const weatherEmoji = getWeatherEmoji(weather);

  const tempDisplay = getTemperatureGaugeDisplay(temperature, trackerTemperatureUnit);
  const hasTemperature = parseTemperatureValue(temperature) !== null || getTemperatureKeywordHint(temperature) !== null;

  const isCompact = trackerPanelSizeProfile === "compact";
  const isExpanded = trackerPanelSizeProfile === "expanded";
  const headlineLimit = isCompact ? 11 : isExpanded ? 18 : 14;
  const useHeadline = !hasWeather || weatherLabel.length <= headlineLimit;
  const useThreeLines = !useHeadline && weatherLabel.length > (isExpanded ? 34 : 30);

  return (
    <WorldTileShell label="Forecast" className="min-h-[2.625rem]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.1] [background-image:repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_26%,transparent)_0_1px,transparent_1px_7px)]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-1 right-6 select-none text-[1.75rem] leading-none opacity-[0.16] saturate-125"
      >
        {weatherEmoji}
      </span>

      <div
        className={cn(
          "relative z-[1] grid h-full min-w-0 items-stretch",
          isCompact ? "grid-cols-[minmax(0,1fr)_2.35rem]" : "grid-cols-[minmax(0,1fr)_2.95rem]",
        )}
      >
        <WorldRenderedEdit
          label="Weather"
          value={weather}
          onSave={onSaveWeather}
          placeholder="Set weather"
          className="flex min-w-0 items-center px-1.5 py-1 text-left"
          inputClassName="text-left text-[0.6875rem]"
          editHintClassName="right-1 top-1"
        >
          {useHeadline ? (
            <FittedText
              align="left"
              minScale={0.68}
              className={cn(
                "w-full font-bold leading-tight",
                isCompact ? "text-[0.6875rem]" : "text-[0.75rem]",
                hasWeather ? "text-[var(--foreground)]/92" : "italic text-[var(--muted-foreground)]/72",
              )}
            >
              {weatherLabel}
            </FittedText>
          ) : (
            <span
              className={cn(
                "min-w-0 max-w-full whitespace-normal break-words text-left font-bold text-[var(--foreground)]/92 [overflow-wrap:anywhere] [text-wrap:balance]",
                useThreeLines
                  ? "line-clamp-3 text-[0.5625rem] leading-[0.6875rem]"
                  : "line-clamp-2 text-[0.625rem] leading-[0.75rem]",
              )}
            >
              {weatherLabel}
            </span>
          )}
        </WorldRenderedEdit>

        <WorldRenderedEdit
          label="Temperature"
          value={temperature}
          onSave={onSaveTemperature}
          placeholder="Set temp"
          className="flex flex-col items-center justify-center border-l border-[var(--border)]/32 px-0.5 py-0.5 text-center"
          inputClassName="text-center text-[0.625rem]"
          showEditHint={false}
        >
          <WorldThermometerGauge
            percent={tempDisplay.percent}
            color={tempDisplay.color}
            dimmed={!hasTemperature}
            layout={isCompact ? "compact" : "expanded"}
          />
          <span
            className={cn(
              "mt-0.5 max-w-full truncate font-bold leading-none tabular-nums",
              isCompact ? "text-[0.5625rem]" : "text-[0.625rem]",
              hasTemperature ? "text-[var(--foreground)]/90" : "text-[var(--muted-foreground)]/65",
            )}
          >
            {tempDisplay.label}
          </span>
        </WorldRenderedEdit>
      </div>
    </WorldTileShell>
  );
}
