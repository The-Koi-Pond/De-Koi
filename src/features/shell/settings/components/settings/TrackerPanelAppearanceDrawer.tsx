import { useId, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Dock, MessageCircle, RotateCcw } from "lucide-react";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { TrackerPanelIcon } from "../../../../../shared/components/ui/TrackerPanelIcon";
import { TrackerSizeTierIcon } from "../../../../../shared/components/ui/TrackerSizeTierIcon";
import { TEMPERATURE_UNITS } from "../../../../../shared/lib/temperature-units";
import { cn } from "../../../../../shared/lib/utils";
import {
  TRACKER_DATA_PANEL_SECTIONS,
  TRACKER_PANEL_SIZE_PROFILES,
  getTrackerPanelWidthForProfile,
  useUIStore,
  type TrackerDataPanelSection,
  type TrackerPanelSizeProfile,
  type TrackerTemperatureUnit,
  type TrackerThoughtBubbleDisplay,
} from "../../../../../shared/stores/ui.store";
import { ToggleSetting } from "./SettingControls";

interface TrackerPanelAppearanceDrawerProps {
  trackerPanelEnabled: boolean;
  setTrackerPanelEnabled: (enabled: boolean) => void;
  trackerPanelHideHudWidgets: boolean;
  setTrackerPanelHideHudWidgets: (hidden: boolean) => void;
  trackerPanelUseExpressionSprites: boolean;
  setTrackerPanelUseExpressionSprites: (enabled: boolean) => void;
  trackerPanelThoughtBubbleDisplay: TrackerThoughtBubbleDisplay;
  setTrackerPanelThoughtBubbleDisplay: (display: TrackerThoughtBubbleDisplay) => void;
  trackerPanelDockedThoughtsAlwaysVisible: boolean;
  setTrackerPanelDockedThoughtsAlwaysVisible: (visible: boolean) => void;
  trackerPanelSizeProfile: TrackerPanelSizeProfile;
  setTrackerPanelSizeProfile: (profile: TrackerPanelSizeProfile) => void;
  trackerTemperatureUnit: TrackerTemperatureUnit;
  setTrackerTemperatureUnit: (unit: TrackerTemperatureUnit) => void;
}

const TRACKER_SIZE_PROFILE_LABELS: Record<TrackerPanelSizeProfile, string> = {
  compact: "Compact",
  standard: "Standard",
  expanded: "Expanded",
};

const TRACKER_SECTION_LABELS: Record<TrackerDataPanelSection, string> = {
  world: "World",
  persona: "Persona",
  characters: "Characters",
  quests: "Quests",
  custom: "Custom",
};

function TrackerPanelCardOrderSetting({ disabled }: { disabled: boolean }) {
  const trackerPanelSectionOrder = useUIStore((s) => s.trackerPanelSectionOrder);
  const setTrackerPanelSectionOrder = useUIStore((s) => s.setTrackerPanelSectionOrder);
  const listId = useId();

  const orderedSections =
    trackerPanelSectionOrder.length === TRACKER_DATA_PANEL_SECTIONS.length
      ? trackerPanelSectionOrder
      : [...TRACKER_DATA_PANEL_SECTIONS];

  const isCustomOrder = orderedSections.some((section, index) => section !== TRACKER_DATA_PANEL_SECTIONS[index]);
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const open = manualOpen ?? isCustomOrder;

  const moveSection = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= orderedSections.length) return;
    const next = [...orderedSections];
    const current = next[index]!;
    next[index] = next[nextIndex]!;
    next[nextIndex] = current;
    setTrackerPanelSectionOrder(next);
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]/35">
      <div className="flex min-w-0 items-center justify-between gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setManualOpen(!open)}
          aria-expanded={open}
          aria-controls={listId}
          disabled={disabled}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:text-[var(--primary)] disabled:cursor-not-allowed"
        >
          <ChevronDown
            size="0.8125rem"
            aria-hidden
            className={cn("shrink-0 text-[var(--muted-foreground)] transition-transform", !open && "-rotate-90")}
          />
          <span className="truncate">Card order</span>
          {isCustomOrder && (
            <span className="shrink-0 rounded-full bg-[var(--primary)]/15 px-1.5 py-0.5 text-[0.5625rem] font-medium text-[var(--primary)]">
              Custom
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTrackerPanelSectionOrder([...TRACKER_DATA_PANEL_SECTIONS])}
          disabled={disabled || !isCustomOrder}
          title="Reset card order"
          aria-label="Reset card order"
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[0.625rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw size="0.6875rem" aria-hidden />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div id={listId} className="grid gap-1 border-t border-[var(--border)]/70 p-2">
          {orderedSections.map((section, index) => {
            const label = TRACKER_SECTION_LABELS[section];
            return (
              <div
                key={section}
                className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-[var(--secondary)]/40 px-2 py-1.5 ring-1 ring-[var(--border)]/60"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-4 shrink-0 text-center text-[0.625rem] tabular-nums text-[var(--muted-foreground)]">
                    {index + 1}
                  </span>
                  <span className="truncate text-xs text-[var(--foreground)]">{label}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveSection(index, -1)}
                    disabled={disabled || index === 0}
                    title={`Move ${label} up`}
                    aria-label={`Move ${label} up`}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowUp size="0.6875rem" aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveSection(index, 1)}
                    disabled={disabled || index === orderedSections.length - 1}
                    title={`Move ${label} down`}
                    aria-label={`Move ${label} down`}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowDown size="0.6875rem" aria-hidden />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TrackerPanelAppearanceDrawer({
  trackerPanelEnabled,
  setTrackerPanelEnabled,
  trackerPanelHideHudWidgets,
  setTrackerPanelHideHudWidgets,
  trackerPanelUseExpressionSprites,
  setTrackerPanelUseExpressionSprites,
  trackerPanelThoughtBubbleDisplay,
  setTrackerPanelThoughtBubbleDisplay,
  trackerPanelDockedThoughtsAlwaysVisible,
  setTrackerPanelDockedThoughtsAlwaysVisible,
  trackerPanelSizeProfile,
  setTrackerPanelSizeProfile,
  trackerTemperatureUnit,
  setTrackerTemperatureUnit,
}: TrackerPanelAppearanceDrawerProps) {
  const [drawerOpen, setDrawerOpen] = useState(true);
  const drawerContentId = useId();
  const isFahrenheit = trackerTemperatureUnit === TEMPERATURE_UNITS[1];

  const handleToggleEnabled = () => {
    const nextEnabled = !trackerPanelEnabled;
    setTrackerPanelEnabled(nextEnabled);
    if (nextEnabled) {
      setDrawerOpen(true);
    }
  };

  const handleToggleTemperatureUnit = () => {
    const nextUnit = isFahrenheit ? TEMPERATURE_UNITS[0] : TEMPERATURE_UNITS[1];
    setTrackerTemperatureUnit(nextUnit);
  };

  return (
    <div
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border transition-colors",
        trackerPanelEnabled
          ? "border-[var(--primary)]/30 bg-[var(--secondary)]/30"
          : "border-[var(--border)] bg-[var(--secondary)]/20",
      )}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <TrackerPanelIcon size="0.9375rem" className="shrink-0 opacity-85" />
          <span className="truncate text-xs font-semibold text-[var(--foreground)]">Tracker panel</span>
          <HelpTooltip text="Customize the side tracker panel used for world state, persona, characters, quests, and custom trackers." />
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={trackerPanelEnabled}
          aria-label="Enable tracker panel"
          onClick={handleToggleEnabled}
          className={cn(
            "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]/40",
            trackerPanelEnabled
              ? "border-[var(--primary)] bg-[var(--primary)]"
              : "border-[var(--border)] bg-[var(--background)]/70",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform",
              trackerPanelEnabled ? "translate-x-[1.125rem]" : "translate-x-0.5",
            )}
          />
        </button>
        <button
          type="button"
          onClick={() => setDrawerOpen((current) => !current)}
          aria-expanded={drawerOpen}
          aria-controls={drawerContentId}
          aria-label={drawerOpen ? "Collapse tracker panel settings" : "Expand tracker panel settings"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
        >
          <ChevronDown
            size="0.875rem"
            aria-hidden
            className={cn("transition-transform", !drawerOpen && "-rotate-90")}
          />
        </button>
      </div>

      {drawerOpen && (
        <div id={drawerContentId} className="border-t border-[var(--border)]/70 p-3">
          <fieldset
            disabled={!trackerPanelEnabled}
            className={cn("min-w-0 space-y-3 border-0 p-0", !trackerPanelEnabled && "opacity-50")}
          >
            <div className="space-y-1">
              <ToggleSetting
                label="Replace tracker HUD icons"
                checked={trackerPanelHideHudWidgets}
                onChange={setTrackerPanelHideHudWidgets}
                disabled={!trackerPanelEnabled}
                help="Hide the floating tracker HUD icons while the side tracker panel is enabled."
              />
              <ToggleSetting
                label="Use expression sprites for tracker portraits"
                checked={trackerPanelUseExpressionSprites}
                onChange={setTrackerPanelUseExpressionSprites}
                disabled={!trackerPanelEnabled}
                help="Show each character's active expression sprite in the tracker panel instead of their avatar portrait."
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--foreground)]">Desktop size</span>
                <HelpTooltip text="Choose the tracker panel width on desktop screens." />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {TRACKER_PANEL_SIZE_PROFILES.map((profile) => {
                  const active = trackerPanelSizeProfile === profile;
                  const widthPx = getTrackerPanelWidthForProfile(profile);
                  return (
                    <button
                      key={profile}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTrackerPanelSizeProfile(profile)}
                      className={cn(
                        "flex min-w-0 flex-col items-center gap-1 rounded-lg border px-2 py-2 text-center transition-colors",
                        active
                          ? "border-[var(--primary)] bg-[var(--primary)]/12 text-[var(--foreground)]"
                          : "border-[var(--border)] bg-[var(--background)]/40 text-[var(--muted-foreground)] hover:border-[var(--primary)]/45 hover:text-[var(--foreground)]",
                        "disabled:cursor-not-allowed disabled:hover:border-[var(--border)]",
                      )}
                    >
                      <TrackerSizeTierIcon sizeProfile={profile} />
                      <span className="w-full truncate text-[0.6875rem] font-medium">
                        {TRACKER_SIZE_PROFILE_LABELS[profile]}
                      </span>
                      <span className="text-[0.5625rem] tabular-nums text-[var(--muted-foreground)]">{widthPx}px</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--foreground)]">Thought display mode</span>
                <HelpTooltip text="Show inner thoughts docked inside tracker cards or as floating speech bubbles." />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  {
                    value: "inline" as const,
                    label: "Docked",
                    description: "Inside tracker cards",
                    icon: Dock,
                  },
                  {
                    value: "floating" as const,
                    label: "Floating",
                    description: "Pop-out thought bubbles",
                    icon: MessageCircle,
                  },
                ].map((option) => {
                  const active = trackerPanelThoughtBubbleDisplay === option.value;
                  const Icon = option.icon;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTrackerPanelThoughtBubbleDisplay(option.value)}
                      className={cn(
                        "flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                        active
                          ? "border-[var(--primary)] bg-[var(--primary)]/12 text-[var(--foreground)]"
                          : "border-[var(--border)] bg-[var(--background)]/40 text-[var(--muted-foreground)] hover:border-[var(--primary)]/45 hover:text-[var(--foreground)]",
                        "disabled:cursor-not-allowed disabled:hover:border-[var(--border)]",
                      )}
                    >
                      <Icon size="0.875rem" aria-hidden className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.6875rem] font-medium">{option.label}</span>
                        <span className="block truncate text-[0.5625rem] text-[var(--muted-foreground)]">
                          {option.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <ToggleSetting
              label="Always show Docked thoughts"
              checked={trackerPanelDockedThoughtsAlwaysVisible}
              onChange={setTrackerPanelDockedThoughtsAlwaysVisible}
              disabled={!trackerPanelEnabled}
              help="Keep docked character thoughts expanded instead of toggling them open per card."
            />

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)]/35 px-2.5 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--foreground)]">Temperature unit</span>
                <HelpTooltip text="Display world temperatures in Celsius (°C) or Fahrenheit (°F)." />
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isFahrenheit}
                aria-label="Temperature unit"
                onClick={handleToggleTemperatureUnit}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--secondary)]/60 p-0.5 text-[0.6875rem] font-medium transition-colors hover:border-[var(--primary)]/50 disabled:cursor-not-allowed"
              >
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 transition-colors",
                    !isFahrenheit
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "text-[var(--muted-foreground)]",
                  )}
                >
                  °C
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 transition-colors",
                    isFahrenheit
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "text-[var(--muted-foreground)]",
                  )}
                >
                  °F
                </span>
              </button>
            </div>

            <TrackerPanelCardOrderSetting disabled={!trackerPanelEnabled} />
          </fieldset>
        </div>
      )}
    </div>
  );
}
