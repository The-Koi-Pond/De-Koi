import { Suspense, lazy } from "react";
import { BarChart3, Package, Scroll, SlidersHorizontal, Users } from "lucide-react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
} from "../../../../engine/contracts/types/tracker-state";
import { cn } from "../../../../shared/lib/utils";
import type { HudPosition } from "../../../../shared/stores/ui.store";
import { getTrackerStatPercent } from "../../../runtime/world-state/index";
import type { TrackerRetryControls } from "./RoleplayHUDTrackerSectionLayout";
import {
  DeferredHUDPanelFallback,
  WIDGET,
  WidgetPopover,
  getWidgetPreviewFontSize,
  useCyclingWidgetIndex,
  useWidgetPopoverController,
} from "./RoleplayHUDWidgetShell";

const PersonaStatsPanel = lazy(() =>
  import("./RoleplayHUDPanels").then((module) => ({ default: module.PersonaStatsPanel })),
);

const CharactersPanel = lazy(() =>
  import("./RoleplayHUDPanels").then((module) => ({ default: module.CharactersPanel })),
);

const InventoryPanel = lazy(() => import("./RoleplayHUDPanels").then((module) => ({ default: module.InventoryPanel })));

const QuestsPanel = lazy(() => import("./RoleplayHUDPanels").then((module) => ({ default: module.QuestsPanel })));

const CustomTrackerPanel = lazy(() =>
  import("./RoleplayHUDPanels").then((module) => ({ default: module.CustomTrackerPanel })),
);

interface CharactersWidgetProps extends TrackerRetryControls {
  characters: PresentCharacter[];
  onUpdate: (chars: PresentCharacter[]) => void;
  chatId?: string;
  layout?: HudPosition;
}

export function CharactersWidget({
  characters,
  onUpdate,
  chatId,
  layout = "top",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CharactersWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);
  const visible = characters.slice(0, 3);
  const overflow = Math.max(0, characters.length - visible.length);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Present Characters"
        aria-label="Present Characters"
        aria-expanded={open}
        className={cn(WIDGET, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        {characters.length > 0 ? (
          <span className="flex flex-wrap items-center justify-center gap-0.5 leading-none">
            {visible.map((character, idx) => (
              <span key={character.characterId || idx} className="text-[0.6875rem] leading-none">
                {character.emoji || "👤"}
              </span>
            ))}
            {overflow > 0 && (
              <span className="text-[0.5625rem] font-semibold leading-none text-[var(--muted-foreground)]">
                +{overflow}
              </span>
            )}
          </span>
        ) : (
          <Users size="0.9375rem" className="shrink-0 text-emerald-400/80" aria-hidden="true" />
        )}
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-72 max-h-80 overflow-y-auto"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading characters…" />}>
          <CharactersPanel
            characters={characters}
            onUpdate={onUpdate}
            chatId={chatId}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </>
  );
}

interface PersonaStatsWidgetProps extends TrackerRetryControls {
  bars: CharacterStat[];
  onUpdate: (bars: CharacterStat[]) => void;
  status?: string;
  onUpdateStatus?: (status: string) => void;
  layout?: HudPosition;
}

export function PersonaStatsWidget({
  bars,
  onUpdate,
  status = "",
  onUpdateStatus,
  layout = "top",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: PersonaStatsWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);
  const previewBars = bars.slice(0, 4);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Persona Stats"
        aria-label="Persona Stats"
        aria-expanded={open}
        className={cn(WIDGET, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        {previewBars.length > 0 ? (
          <span className="flex w-7 flex-col gap-0.5" aria-hidden="true">
            {previewBars.map((bar, idx) => {
              const pct = getTrackerStatPercent(bar);
              return (
                <span key={bar.statId || idx} className="block h-1 w-full overflow-hidden rounded-full bg-white/15">
                  <span
                    className="block h-full rounded-full transition-[width]"
                    style={{ width: `${pct}%`, backgroundColor: bar.color || "#8b5cf6" }}
                  />
                </span>
              );
            })}
          </span>
        ) : (
          <BarChart3 size="0.9375rem" className="shrink-0 text-violet-400/80" aria-hidden="true" />
        )}
        <span className="text-[0.625rem] font-medium md:hidden">Persona</span>
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-60 max-h-80 overflow-y-auto"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading stats…" />}>
          <PersonaStatsPanel
            bars={bars}
            onUpdate={onUpdate}
            status={status}
            onUpdateStatus={onUpdateStatus}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </>
  );
}

interface CustomTrackerWidgetProps extends TrackerRetryControls {
  fields: CustomTrackerField[];
  onUpdate: (fields: CustomTrackerField[]) => void;
  layout?: HudPosition;
}

export function CustomTrackerWidget({
  fields,
  onUpdate,
  layout = "top",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: CustomTrackerWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);
  const { animKey, cycleIdx } = useCyclingWidgetIndex(fields.length);
  const activeField = fields[cycleIdx];
  const previewLabel = activeField
    ? activeField.value.trim()
      ? `${activeField.name}: ${activeField.value}`
      : activeField.name
    : "";
  const previewFontSize = previewLabel ? getWidgetPreviewFontSize(previewLabel) : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Custom Tracker"
        aria-label="Custom Tracker"
        aria-expanded={open}
        className={cn(WIDGET, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        {previewLabel ? (
          <span
            key={animKey}
            style={{ fontSize: `${previewFontSize}px` }}
            className="line-clamp-3 break-words px-0.5 text-center font-medium leading-tight text-foreground/90 animate-[inventory-cycle_0.3s_ease-out]"
          >
            {previewLabel}
          </span>
        ) : (
          <SlidersHorizontal size="0.9375rem" className="shrink-0 text-sky-400/80" aria-hidden="true" />
        )}
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-72 max-h-80 overflow-y-auto"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading custom tracker…" />}>
          <CustomTrackerPanel
            fields={fields}
            onUpdate={onUpdate}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </>
  );
}

interface InventoryWidgetProps {
  items: InventoryItem[];
  onUpdate: (items: InventoryItem[]) => void;
  layout?: HudPosition;
}

export function InventoryWidget({ items, onUpdate, layout = "top" }: InventoryWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);
  const { animKey, cycleIdx } = useCyclingWidgetIndex(items.length);
  const activeItem = items[cycleIdx];
  const previewLabel = activeItem
    ? activeItem.quantity > 1
      ? `${activeItem.name} ×${activeItem.quantity}`
      : activeItem.name
    : "";
  const previewFontSize = previewLabel ? getWidgetPreviewFontSize(previewLabel) : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Inventory"
        aria-label="Inventory"
        aria-expanded={open}
        className={cn(WIDGET, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        {previewLabel ? (
          <span
            key={animKey}
            style={{ fontSize: `${previewFontSize}px` }}
            className="line-clamp-3 break-words px-0.5 text-center font-medium leading-tight text-foreground/90 animate-[inventory-cycle_0.3s_ease-out]"
          >
            {previewLabel}
          </span>
        ) : (
          <Package size="0.9375rem" className="shrink-0 text-amber-400/80" aria-hidden="true" />
        )}
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-64 max-h-80 overflow-y-auto"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading inventory…" />}>
          <InventoryPanel items={items} onUpdate={onUpdate} />
        </Suspense>
      </WidgetPopover>
    </>
  );
}

interface QuestsWidgetProps extends TrackerRetryControls {
  quests: QuestProgress[];
  onUpdate: (quests: QuestProgress[]) => void;
  layout?: HudPosition;
}

export function QuestsWidget({
  quests,
  onUpdate,
  layout = "top",
  onRerunSingleTracker,
  isTrackerRetryBusy,
}: QuestsWidgetProps) {
  const { open, buttonRef, close, toggle, placement } = useWidgetPopoverController(layout);
  const incompleteQuests = quests.filter((quest) => !quest.completed);
  const latestQuest = incompleteQuests[incompleteQuests.length - 1];
  const activeObjective = latestQuest?.objectives.find((objective) => !objective.completed);
  const tickerText = (activeObjective?.text || latestQuest?.name || "").trim();

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        title="Active Quests"
        aria-label="Active Quests"
        aria-expanded={open}
        className={cn(WIDGET, open && "border-[var(--primary)]/50 bg-[var(--primary)]/15")}
      >
        {tickerText ? (
          <span className="widget-scroll-text block w-8 whitespace-nowrap text-[0.5625rem] font-medium leading-none text-amber-200/90">
            <span className="inline-flex min-w-max animate-[widget-scroll_8s_linear_infinite]">
              <span className="pr-4">{tickerText}</span>
              <span className="pr-4" aria-hidden="true">
                {tickerText}
              </span>
            </span>
          </span>
        ) : (
          <Scroll size="0.9375rem" className="shrink-0 text-amber-400/80" aria-hidden="true" />
        )}
      </button>

      <WidgetPopover
        open={open}
        onClose={close}
        anchorRef={buttonRef}
        placement={placement}
        className="w-72 max-h-96 overflow-y-auto"
      >
        <Suspense fallback={<DeferredHUDPanelFallback label="Loading quests…" />}>
          <QuestsPanel
            quests={quests}
            onUpdate={onUpdate}
            onRerunSingleTracker={onRerunSingleTracker}
            isTrackerRetryBusy={isTrackerRetryBusy}
          />
        </Suspense>
      </WidgetPopover>
    </>
  );
}
