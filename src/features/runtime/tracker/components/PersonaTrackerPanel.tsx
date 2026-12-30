import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Backpack, User } from "lucide-react";
import type { Persona } from "../../../../engine/contracts/types/persona";
import type { CharacterStat, InventoryItem } from "../../../../engine/contracts/types/tracker-state";
import {
  cleanTrackerCardColorConfig,
  getTrackerCardPortraitView,
  parseTrackerCardColorConfig,
  serializeTrackerCardColorConfig,
  TRACKER_CARD_COLOR_PREVIEW_BASE_FIELD,
} from "../../../../shared/lib/tracker-card-colors";
import type { TrackerPanelSide } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { useUpdatePersona } from "../../../catalog/personas/index";
import { usePersonaSprites, type SpriteInfo } from "../../../catalog/sprites/index";
import { getSpriteExpressionForPersona } from "../../visuals/sprite-expression-lookup";
import {
  getOppositeTrackerProfileSide,
  getTrackerProfilePortraitSide,
  TRACKER_PROFILE_DETAILS_SEAM_BORDER_CLASS_BY_SIDE,
  TRACKER_PROFILE_GRID_CLASS,
  TRACKER_PROFILE_GRID_CLASS_BY_PORTRAIT_SIDE,
  TRACKER_PROFILE_ORDER_CLASS_BY_SIDE,
} from "../lib/tracker-profile-layout";
import { PersonaInventoryRow } from "./PersonaInventoryRow";
import { PersonaPortraitStage } from "./PersonaPortraitStage";
import {
  TRACKER_PORTRAIT_DEFAULT_FOCUS_Y,
  TRACKER_PORTRAIT_EXPRESSION_DEFAULT_FOCUS_Y,
  TRACKER_PORTRAIT_EXPRESSION_FOCUS_Y_MAX,
  TRACKER_PORTRAIT_MAX_ZOOM,
  TRACKER_PORTRAIT_MIN_ZOOM,
  TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_MAX_CLASS,
  TRACKER_PROFILE_PORTRAIT_MEDIA_STAGE_REM,
  TRACKER_PROFILE_PORTRAIT_ROOMY_MEDIA_STAGE_REM,
} from "./tracker-data-sidebar.constants";
import {
  AddRowButton,
  EmptySection,
  InlineAddRow,
  InlineEdit,
  SectionHeader,
  TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS,
  TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS,
  TRACKER_PROFILE_CARD_FRAME_CLASS,
  TRACKER_PROFILE_STATUS_STRIP_CLASS,
  TRACKER_PROFILE_SURFACE_TEXTURE_CLASS,
  TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS,
  TrackerProfileDisplayWash,
  TrackerProfileEdgeHighlight,
} from "./tracker-data-sidebar.controls";
import { StatList } from "./tracker-data-sidebar.stats";
import { clampNumber, visibleText } from "./tracker-display.helpers";
import { getPersonaAmbienceStyle } from "./tracker-persona-profile-style";
import { resolveSpriteUrl } from "./tracker-sprite.helpers";
import { getPersonaStatDensity } from "./tracker-stat-layout";
import type { TrackerPortraitStageMediaKind } from "./TrackerPortraitStage";
import { TrackerProfileNameplate } from "./TrackerProfileNameplate";

const PORTRAIT_FOCUS_SAVE_DEBOUNCE_MS = 180;

interface PendingPortraitSave {
  personaId: string;
  baseConfigRaw: unknown;
  focusX: number;
  focusY: number;
  zoom: number;
}

function getPersonaPreviewBaseConfig(persona: Persona | null): string | undefined {
  if (!persona || typeof persona !== "object") return undefined;
  const raw = (persona as unknown as Record<string, unknown>)[TRACKER_CARD_COLOR_PREVIEW_BASE_FIELD];
  return typeof raw === "string" ? raw : undefined;
}

export function PersonaInventoryPanel({
  persona,
  personaStats,
  inventory,
  status,
  spriteExpressions,
  expressionSpritesEnabled,
  trackerPanelSide,
  onUpdatePersonaStats,
  onAddPersonaStat,
  onSaveStatus,
  onUpdateInventoryItem,
  onRemoveInventoryItem,
  onAddInventoryItem,
  addMode = false,
  deleteMode = false,
  action,
  collapsed = false,
  onToggleCollapsed,
}: {
  persona: Persona | null;
  personaStats: CharacterStat[];
  inventory: InventoryItem[];
  status: string;
  spriteExpressions: Record<string, string>;
  expressionSpritesEnabled: boolean;
  trackerPanelSide: TrackerPanelSide;
  onUpdatePersonaStats?: (stats: CharacterStat[]) => void;
  onAddPersonaStat?: () => void;
  onSaveStatus?: (status: string) => void;
  onUpdateInventoryItem?: (index: number, item: InventoryItem) => void;
  onRemoveInventoryItem?: (index: number) => void;
  onAddInventoryItem?: () => void;
  addMode?: boolean;
  deleteMode?: boolean;
  action?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const updatePersona = useUpdatePersona();
  const updatePersonaMutateRef = useRef(updatePersona.mutate);
  updatePersonaMutateRef.current = updatePersona.mutate;

  const { data: personaSprites } = usePersonaSprites(expressionSpritesEnabled && persona?.id ? persona.id : null);
  const expression = expressionSpritesEnabled
    ? getSpriteExpressionForPersona(spriteExpressions, persona?.id, persona?.name)
    : undefined;
  const spriteUrl = expression ? resolveSpriteUrl(personaSprites as SpriteInfo[] | undefined, expression) : null;
  const media = spriteUrl ?? persona?.avatarPath ?? null;
  const mediaKind: TrackerPortraitStageMediaKind | null = spriteUrl ? "expression" : media ? "art" : null;
  const defaultPortraitFocusY =
    mediaKind === "expression" ? TRACKER_PORTRAIT_EXPRESSION_DEFAULT_FOCUS_Y : TRACKER_PORTRAIT_DEFAULT_FOCUS_Y;
  const portraitFocusYMax = mediaKind === "expression" ? TRACKER_PORTRAIT_EXPRESSION_FOCUS_Y_MAX : 100;

  const parsedColorConfig = parseTrackerCardColorConfig(persona?.trackerCardColors);
  const savedPortraitView = getTrackerCardPortraitView(parsedColorConfig, { y: defaultPortraitFocusY });

  const [localPortraitView, setLocalPortraitView] = useState<{
    personaId: string | null;
    x: number;
    y: number;
    zoom: number;
  }>({
    personaId: persona?.id ?? null,
    x: savedPortraitView.x,
    y: savedPortraitView.y,
    zoom: savedPortraitView.zoom,
  });

  const pendingPortraitSaveRef = useRef<PendingPortraitSave | null>(null);
  const portraitSaveTimerRef = useRef<number | null>(null);

  const flushPortraitSave = useCallback(() => {
    if (portraitSaveTimerRef.current !== null) {
      window.clearTimeout(portraitSaveTimerRef.current);
      portraitSaveTimerRef.current = null;
    }
    const pending = pendingPortraitSaveRef.current;
    if (!pending) return;
    pendingPortraitSaveRef.current = null;

    const baseConfig = parseTrackerCardColorConfig(pending.baseConfigRaw);
    const nextConfig = cleanTrackerCardColorConfig({
      ...baseConfig,
      portraitFocusX: pending.focusX,
      portraitFocusY: pending.focusY,
      portraitZoom: pending.zoom,
    });
    updatePersonaMutateRef.current({
      id: pending.personaId,
      trackerCardColors: serializeTrackerCardColorConfig(nextConfig),
    });
  }, []);

  useEffect(() => {
    if (pendingPortraitSaveRef.current && pendingPortraitSaveRef.current.personaId !== (persona?.id ?? null)) {
      flushPortraitSave();
    }
    if (!pendingPortraitSaveRef.current) {
      setLocalPortraitView({
        personaId: persona?.id ?? null,
        x: savedPortraitView.x,
        y: savedPortraitView.y,
        zoom: savedPortraitView.zoom,
      });
    }
  }, [flushPortraitSave, persona?.id, savedPortraitView.x, savedPortraitView.y, savedPortraitView.zoom]);

  useEffect(() => () => flushPortraitSave(), [flushPortraitSave]);

  const handlePortraitFocusChange = useCallback(
    (nextX: number, nextY: number, nextZoom: number) => {
      if (!persona?.id) return;
      const clampedX = clampNumber(Math.round(nextX), 0, 100);
      const clampedY = clampNumber(Math.round(nextY), 0, portraitFocusYMax);
      const clampedZoom =
        Math.round(clampNumber(nextZoom, TRACKER_PORTRAIT_MIN_ZOOM, TRACKER_PORTRAIT_MAX_ZOOM) * 100) / 100;

      setLocalPortraitView({
        personaId: persona.id,
        x: clampedX,
        y: clampedY,
        zoom: clampedZoom,
      });

      const previewBase = getPersonaPreviewBaseConfig(persona);
      pendingPortraitSaveRef.current = {
        personaId: persona.id,
        baseConfigRaw: previewBase ?? persona.trackerCardColors,
        focusX: clampedX,
        focusY: clampedY,
        zoom: clampedZoom,
      };

      if (portraitSaveTimerRef.current !== null) {
        window.clearTimeout(portraitSaveTimerRef.current);
      }
      portraitSaveTimerRef.current = window.setTimeout(flushPortraitSave, PORTRAIT_FOCUS_SAVE_DEBOUNCE_MS);
    },
    [flushPortraitSave, persona, portraitFocusYMax],
  );

  const portraitSide = getTrackerProfilePortraitSide(trackerPanelSide);
  const detailsSide = getOppositeTrackerProfileSide(portraitSide);
  const hasStats = personaStats.length > 0 || (addMode && !!onAddPersonaStat);
  const statAllowance = status.trim()
    ? TRACKER_PROFILE_PORTRAIT_MEDIA_STAGE_REM
    : TRACKER_PROFILE_PORTRAIT_ROOMY_MEDIA_STAGE_REM;
  const statDensity = getPersonaStatDensity(personaStats.length, Boolean(addMode && onAddPersonaStat), statAllowance);
  const activePortraitView =
    localPortraitView.personaId === (persona?.id ?? null) ? localPortraitView : savedPortraitView;
  const addAction =
    addMode && onAddInventoryItem ? <AddRowButton label="Add item" onClick={onAddInventoryItem} /> : undefined;

  const renderInventoryItems = (inlineShelf: boolean) => {
    if (inventory.length === 0) {
      if (addMode && onAddInventoryItem) {
        return <InlineAddRow label="Add item" onClick={onAddInventoryItem} />;
      }
      return <EmptySection text="Inventory empty." />;
    }

    return (
      <div className={cn("grid gap-0.5", inlineShelf ? "grid-cols-1" : "grid-cols-1 @min-[260px]:grid-cols-2")}>
        {inventory.map((item, index) => (
          <PersonaInventoryRow
            key={item.inventoryItemId || `${item.name}-${index}`}
            item={item}
            onUpdate={(next) => onUpdateInventoryItem?.(index, next)}
            onRemove={() => onRemoveInventoryItem?.(index)}
            deleteMode={deleteMode}
            fullWidth={!inlineShelf && inventory.length % 2 === 1 && index === inventory.length - 1}
          />
        ))}
        {addMode && onAddInventoryItem && (
          <div className="col-span-full pt-0.5">
            <InlineAddRow label="Add item" onClick={onAddInventoryItem} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative border-b border-[var(--border)]">
      <SectionHeader
        icon={<User size="0.6875rem" />}
        title="Persona"
        action={action}
        addAction={addAction}
        collapsed={collapsed}
        onToggle={onToggleCollapsed}
      />

      {!collapsed && (
        <div className="px-1 py-1">
          <div
            className={cn(TRACKER_PROFILE_CARD_FRAME_CLASS, "rounded-[0.5625rem]")}
            style={getPersonaAmbienceStyle(persona)}
          >
            <div aria-hidden="true" className={TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS} />
            <div aria-hidden="true" className={TRACKER_PROFILE_SURFACE_TEXTURE_CLASS} />
            <div aria-hidden="true" className={TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS} />
            <TrackerProfileDisplayWash />
            <TrackerProfileEdgeHighlight />

            <div className={cn(TRACKER_PROFILE_GRID_CLASS, TRACKER_PROFILE_GRID_CLASS_BY_PORTRAIT_SIDE[portraitSide])}>
              <TrackerProfileNameplate value={visibleText(persona?.name, "Persona")} placeholder="Persona" />

              <PersonaPortraitStage
                persona={persona}
                media={media}
                mediaKind={mediaKind}
                defaultPortraitFocusY={defaultPortraitFocusY}
                portraitFocusX={activePortraitView.x}
                portraitFocusY={activePortraitView.y}
                portraitZoom={activePortraitView.zoom}
                side={portraitSide}
                onPortraitFocusChange={persona?.id ? handlePortraitFocusChange : undefined}
              />

              <div
                className={cn(
                  "relative z-[1] flex min-w-0 flex-col justify-center overflow-y-auto border-[color-mix(in_srgb,var(--tracker-profile-rule,var(--border))_68%,transparent)] p-1",
                  TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_MAX_CLASS,
                  TRACKER_PROFILE_ORDER_CLASS_BY_SIDE[detailsSide],
                  TRACKER_PROFILE_DETAILS_SEAM_BORDER_CLASS_BY_SIDE[detailsSide],
                )}
              >
                {hasStats ? (
                  <StatList
                    stats={personaStats}
                    onChange={onUpdatePersonaStats}
                    onAdd={onAddPersonaStat}
                    density={statDensity}
                    visualTone="instrument"
                    addMode={addMode}
                    deleteMode={deleteMode}
                  />
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1 px-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-[color:var(--tracker-profile-muted-text,var(--muted-foreground))]">
                      <Backpack size="0.625rem" />
                      <span>Inventory</span>
                    </div>
                    {renderInventoryItems(true)}
                  </div>
                )}
              </div>
            </div>

            {(status.trim() || onSaveStatus) && (
              <div className="relative z-[1] px-1 pt-1">
                <div className={cn(TRACKER_PROFILE_STATUS_STRIP_CLASS, "px-1.5 py-1")}>
                  <span className="shrink-0 text-[0.5625rem] font-semibold uppercase tracking-wider text-[color:var(--tracker-profile-muted-text,var(--muted-foreground))]">
                    Status
                  </span>
                  {onSaveStatus ? (
                    <InlineEdit
                      value={status}
                      onSave={onSaveStatus}
                      placeholder="Set status"
                      title={visibleText(status, "Status")}
                      previewLineCount={2}
                      showEditHint={false}
                      className="w-full min-w-0 px-0.5 py-0 text-[0.6875rem] leading-[0.875rem] text-[color:var(--tracker-profile-text,var(--foreground))]"
                    />
                  ) : (
                    <span className="min-w-0 break-words text-[0.6875rem] leading-[0.875rem]">
                      {visibleText(status, "")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {hasStats && (inventory.length > 0 || (addMode && onAddInventoryItem)) && (
              <div className="relative z-[1] space-y-1 border-t border-[color-mix(in_srgb,var(--tracker-profile-rule,var(--border))_68%,transparent)] p-1">
                <div className="flex items-center gap-1 px-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-[color:var(--tracker-profile-muted-text,var(--muted-foreground))]">
                  <Backpack size="0.625rem" />
                  <span>Inventory</span>
                </div>
                {renderInventoryItems(false)}
              </div>
            )}

            <div aria-hidden="true" className={TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS} />
          </div>
        </div>
      )}
    </div>
  );
}
