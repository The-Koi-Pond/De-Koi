import type { CSSProperties } from "react";
import type { TourSide } from "./onboarding-steps";

const SPOTLIGHT_PAD = 8;
const MOBILE_BREAKPOINT = 640;
const ESTIMATED_CARD_HEIGHT = 260;

export interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function rectsEqual(a: TargetRect | null, b: TargetRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

function toTargetRect(el: HTMLElement): TargetRect {
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}

export function measureTourTarget(target: string): TargetRect | null {
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(target) : target;
  const matches = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${escaped}"]`));
  if (matches.length === 0) return null;

  for (const el of matches) {
    const rect = toTargetRect(el);
    if (rect.width <= 0 || rect.height <= 0) continue;
    const style = window.getComputedStyle(el);
    if (style.display !== "none" && style.visibility !== "hidden") {
      return rect;
    }
  }

  return toTargetRect(matches[0]);
}

export function computeSpotlightStyle(targetRect: TargetRect): CSSProperties {
  return {
    top: targetRect.top - SPOTLIGHT_PAD,
    left: targetRect.left - SPOTLIGHT_PAD,
    width: targetRect.width + SPOTLIGHT_PAD * 2,
    height: targetRect.height + SPOTLIGHT_PAD * 2,
  };
}

export function computeTooltipStyle(
  targetRect: TargetRect,
  preferredSide: TourSide,
  viewportWidth: number,
  viewportHeight: number,
): CSSProperties {
  if (viewportWidth < MOBILE_BREAKPOINT) {
    const margin = 12;
    const gap = 8;
    const width = Math.min(viewportWidth - 24, 320);
    const left = Math.max(margin, Math.round((viewportWidth - width) / 2));
    const belowTarget = targetRect.top + targetRect.height + SPOTLIGHT_PAD + gap;
    const top = Math.max(margin, Math.min(belowTarget, Math.round(viewportHeight * 0.55)));
    const maxHeight = Math.max(200, viewportHeight - top - margin);

    return {
      position: "fixed",
      top,
      left,
      width,
      maxHeight,
      overflowY: "auto",
      overscrollBehavior: "contain",
    };
  }

  const margin = 16;
  const gap = 16;
  const width = Math.min(320, viewportWidth - 32);

  const spotTop = targetRect.top - SPOTLIGHT_PAD;
  const spotLeft = targetRect.left - SPOTLIGHT_PAD;
  const spotBottom = targetRect.top + targetRect.height + SPOTLIGHT_PAD;
  const spotRight = targetRect.left + targetRect.width + SPOTLIGHT_PAD;

  const spaceRight = viewportWidth - spotRight - gap - margin;
  const spaceLeft = spotLeft - gap - margin;
  const spaceBottom = viewportHeight - spotBottom - gap - margin;
  const spaceTop = spotTop - gap - margin;

  let side: TourSide = preferredSide;
  if (side === "right" && spaceRight < width && spaceLeft >= spaceRight) {
    side = "left";
  } else if (side === "left" && spaceLeft < width && spaceRight >= spaceLeft) {
    side = "right";
  } else if (side === "bottom" && spaceBottom < ESTIMATED_CARD_HEIGHT && spaceTop >= spaceBottom) {
    side = "top";
  } else if (side === "top" && spaceTop < ESTIMATED_CARD_HEIGHT && spaceBottom >= spaceTop) {
    side = "bottom";
  }

  let rawLeft = targetRect.left;
  let rawTop = targetRect.top;

  switch (side) {
    case "right":
      rawLeft = spotRight + gap;
      rawTop = targetRect.top;
      break;
    case "left":
      rawLeft = spotLeft - gap - width;
      rawTop = targetRect.top;
      break;
    case "bottom":
      rawLeft = targetRect.left + targetRect.width / 2 - width / 2;
      rawTop = spotBottom + gap;
      break;
    case "top":
      rawLeft = targetRect.left + targetRect.width / 2 - width / 2;
      rawTop = spotTop - gap - ESTIMATED_CARD_HEIGHT;
      break;
  }

  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const maxTop = Math.max(margin, viewportHeight - ESTIMATED_CARD_HEIGHT - margin);
  const left = Math.round(Math.min(Math.max(margin, rawLeft), maxLeft));
  const top = Math.round(Math.min(Math.max(margin, rawTop), maxTop));
  const maxHeight = Math.max(200, viewportHeight - top - margin);

  return {
    position: "fixed",
    top,
    left,
    width,
    maxHeight,
    overflowY: "auto",
    overscrollBehavior: "contain",
  };
}
