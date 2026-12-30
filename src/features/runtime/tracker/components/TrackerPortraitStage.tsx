import { useCallback, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ImagePlus, Minus, Plus, RotateCcw } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";
import {
  TRACKER_PROFILE_PORTRAIT_FADE_CLASS_BY_OUTSIDE_SIDE,
  TRACKER_PROFILE_PORTRAIT_LOWER_OUTSIDE_FRAME_CLASS_BY_SIDE,
  TRACKER_PROFILE_PORTRAIT_LOWER_OUTSIDE_RADIUS_CLASS_BY_SIDE,
  type TrackerProfileSide,
} from "../lib/tracker-profile-layout";
import {
  TRACKER_PORTRAIT_DEFAULT_FOCUS_X,
  TRACKER_PORTRAIT_DEFAULT_FOCUS_Y,
  TRACKER_PORTRAIT_DEFAULT_ZOOM,
  TRACKER_PORTRAIT_EXPRESSION_DEFAULT_FOCUS_Y,
  TRACKER_PORTRAIT_EXPRESSION_FOCUS_Y_MAX,
  TRACKER_PORTRAIT_MAX_ZOOM,
  TRACKER_PORTRAIT_MIN_ZOOM,
  TRACKER_PORTRAIT_ZOOM_STEP,
  TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_CLASS,
} from "./tracker-data-sidebar.constants";
import { TrackerPortraitStageBackdrop } from "./tracker-data-sidebar.controls";
import { clampNumber } from "./tracker-display.helpers";

export type TrackerPortraitStageMediaKind = "expression" | "art";

interface TrackerPortraitStageUploadAction {
  ariaLabel: string;
  onClick: () => void;
  title: string;
}

interface TrackerPortraitStageView {
  defaultY?: number;
  onChange: (focusX: number, focusY: number, zoom: number) => void;
  x?: number;
  y?: number;
  zoom?: number;
}

export interface TrackerPortraitStageProps {
  accessibleLabel: string;
  media: string | null;
  mediaKind: TrackerPortraitStageMediaKind | null;
  outsideSide: TrackerProfileSide;
  frameTone?: "featured" | "persona";
  placeholder: ReactNode;
  placeholderVariant?: "avatar" | "initial";
  uploadAction?: TrackerPortraitStageUploadAction;
  view?: TrackerPortraitStageView;
  className?: string;
}

const EMPTY_AVATAR_STAGE_STYLE: CSSProperties = {
  background:
    "radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--tracker-profile-surface-solid, var(--card)) 68%, transparent) 0%, color-mix(in srgb, var(--background) 82%, transparent) 100%)",
};

interface ActivePortraitDrag {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
}

export function TrackerPortraitStage({
  accessibleLabel,
  media,
  mediaKind,
  outsideSide,
  frameTone = "featured",
  placeholder,
  placeholderVariant = "initial",
  uploadAction,
  view,
  className,
}: TrackerPortraitStageProps) {
  const isExpression = mediaKind === "expression";
  const defaultFocusY =
    view?.defaultY ?? (isExpression ? TRACKER_PORTRAIT_EXPRESSION_DEFAULT_FOCUS_Y : TRACKER_PORTRAIT_DEFAULT_FOCUS_Y);
  const maxFocusY = isExpression ? TRACKER_PORTRAIT_EXPRESSION_FOCUS_Y_MAX : 100;

  const [dragView, setDragView] = useState<{ x: number; y: number } | null>(null);
  const activeDragRef = useRef<ActivePortraitDrag | null>(null);

  const focusX = clampNumber(dragView?.x ?? view?.x ?? TRACKER_PORTRAIT_DEFAULT_FOCUS_X, 0, 100);
  const focusY = clampNumber(dragView?.y ?? view?.y ?? defaultFocusY, 0, maxFocusY);
  const zoom = clampNumber(
    view?.zoom ?? TRACKER_PORTRAIT_DEFAULT_ZOOM,
    TRACKER_PORTRAIT_MIN_ZOOM,
    TRACKER_PORTRAIT_MAX_ZOOM,
  );
  const visualFocusY = clampNumber(focusY, 0, 100);
  const expressionOverdragY = isExpression && focusY > 100 ? focusY - 100 : 0;

  const canReposition = !!media && !!view?.onChange;
  const isCustomView =
    Math.round(focusX) !== TRACKER_PORTRAIT_DEFAULT_FOCUS_X ||
    Math.round(focusY) !== Math.round(defaultFocusY) ||
    Math.abs(zoom - TRACKER_PORTRAIT_DEFAULT_ZOOM) >= 0.01;

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!canReposition || event.button !== 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      activeDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: focusX,
        originY: focusY,
        width: rect.width,
        height: rect.height,
      };
      setDragView({ x: focusX, y: focusY });
    },
    [canReposition, focusX, focusY],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const drag = activeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || !view?.onChange) return;

      const sensitivity = Math.max(0.5, zoom);
      const deltaX = ((event.clientX - drag.startX) / drag.width) * (100 / sensitivity);
      const deltaY = ((event.clientY - drag.startY) / drag.height) * (100 / sensitivity);
      const nextX = clampNumber(drag.originX - deltaX, 0, 100);
      const nextY = clampNumber(drag.originY - deltaY, 0, maxFocusY);

      setDragView({ x: nextX, y: nextY });
      view.onChange(nextX, nextY, zoom);
    },
    [maxFocusY, view, zoom],
  );

  const finishDrag = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const drag = activeDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    activeDragRef.current = null;
    setDragView(null);
  }, []);

  const handleZoomDelta = useCallback(
    (delta: number) => {
      if (!view?.onChange) return;
      const nextZoom =
        Math.round(clampNumber(zoom + delta, TRACKER_PORTRAIT_MIN_ZOOM, TRACKER_PORTRAIT_MAX_ZOOM) * 100) / 100;
      view.onChange(focusX, focusY, nextZoom);
    },
    [focusX, focusY, view, zoom],
  );

  const handleResetView = useCallback(() => {
    if (!view?.onChange) return;
    setDragView(null);
    view.onChange(TRACKER_PORTRAIT_DEFAULT_FOCUS_X, defaultFocusY, TRACKER_PORTRAIT_DEFAULT_ZOOM);
  }, [defaultFocusY, view]);

  const mediaStyle: CSSProperties = {
    objectPosition: `${focusX}% ${visualFocusY}%`,
    transformOrigin: `${focusX}% ${visualFocusY}%`,
    transform: zoom !== 1 ? `scale(${zoom})` : undefined,
  };

  const offsetStyle: CSSProperties | undefined =
    expressionOverdragY > 0 ? { transform: `translate3d(0, ${expressionOverdragY}%, 0)` } : undefined;

  return (
    <div
      role="img"
      aria-label={accessibleLabel}
      className={cn(
        "tracker-portrait-stage",
        frameTone === "persona" ? "tracker-portrait-stage--persona" : "tracker-portrait-stage--featured",
        TRACKER_PROFILE_PORTRAIT_FRAME_STAGE_CLASS,
        TRACKER_PROFILE_PORTRAIT_LOWER_OUTSIDE_FRAME_CLASS_BY_SIDE[outsideSide],
        className,
      )}
      style={!media ? EMPTY_AVATAR_STAGE_STYLE : undefined}
    >
      <TrackerPortraitStageBackdrop media={media} />
      <div aria-hidden="true" className="tracker-portrait-stage-inner-glow" />

      {media ? (
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className={cn(
            "tracker-portrait-media-drag-surface",
            canReposition && (dragView ? "cursor-grabbing" : "cursor-grab"),
          )}
        >
          <div className="tracker-portrait-media-offset" style={offsetStyle}>
            <img
              src={media}
              alt=""
              draggable={false}
              className={isExpression ? "tracker-portrait-sprite-image" : "tracker-portrait-art-image"}
              style={mediaStyle}
            />
          </div>
        </div>
      ) : (
        <div className="tracker-portrait-empty">
          <div aria-hidden="true" className="tracker-portrait-empty-floor" />
          {placeholderVariant === "avatar" ? (
            <div className="tracker-portrait-empty-avatar">
              <span>{placeholder}</span>
              {uploadAction && (
                <span aria-hidden="true" className="tracker-portrait-upload-badge">
                  <ImagePlus size="0.625rem" />
                </span>
              )}
            </div>
          ) : (
            <span className="tracker-portrait-empty-initial">{placeholder}</span>
          )}
        </div>
      )}

      <div aria-hidden="true" className="tracker-portrait-tone-overlay" />
      <div
        aria-hidden="true"
        className={cn(
          "tracker-portrait-edge-overlay",
          TRACKER_PROFILE_PORTRAIT_LOWER_OUTSIDE_RADIUS_CLASS_BY_SIDE[outsideSide],
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          "tracker-portrait-top-gleam",
          outsideSide === "left" ? "tracker-portrait-top-gleam--left" : "tracker-portrait-top-gleam--right",
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          "tracker-portrait-bottom-highlight",
          outsideSide === "left"
            ? "tracker-portrait-bottom-highlight--left"
            : "tracker-portrait-bottom-highlight--right",
        )}
      />
      <div
        aria-hidden="true"
        className={cn("tracker-portrait-side-fade", TRACKER_PROFILE_PORTRAIT_FADE_CLASS_BY_OUTSIDE_SIDE[outsideSide])}
      />

      {canReposition && (
        <div className="tracker-portrait-view-controls" onPointerDown={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() => handleZoomDelta(TRACKER_PORTRAIT_ZOOM_STEP)}
            disabled={zoom >= TRACKER_PORTRAIT_MAX_ZOOM}
            title="Zoom portrait in"
            aria-label="Zoom portrait in"
            className="tracker-portrait-view-button disabled:opacity-40"
          >
            <Plus size="0.6875rem" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomDelta(-TRACKER_PORTRAIT_ZOOM_STEP)}
            disabled={zoom <= TRACKER_PORTRAIT_MIN_ZOOM}
            title="Zoom portrait out"
            aria-label="Zoom portrait out"
            className="tracker-portrait-view-button disabled:opacity-40"
          >
            <Minus size="0.6875rem" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            disabled={!isCustomView}
            title="Reset portrait view"
            aria-label="Reset portrait view"
            className="tracker-portrait-view-button disabled:opacity-40"
          >
            <RotateCcw size="0.625rem" />
          </button>
          <span className="sr-only">{`Portrait zoom ${Math.round(zoom * 100)}%`}</span>
        </div>
      )}

      {!media && uploadAction && (
        <button
          type="button"
          onClick={uploadAction.onClick}
          title={uploadAction.title}
          aria-label={uploadAction.ariaLabel}
          className="tracker-portrait-upload-hit-target"
        />
      )}

      {media && uploadAction && (
        <button
          type="button"
          onClick={uploadAction.onClick}
          onPointerDown={(event) => event.stopPropagation()}
          title={uploadAction.title}
          aria-label={uploadAction.ariaLabel}
          className="tracker-portrait-upload-button"
        >
          <ImagePlus size="0.75rem" />
        </button>
      )}
    </div>
  );
}
