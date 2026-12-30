import { clsx, type ClassValue } from "clsx";
import type { CSSProperties } from "react";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function generateClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const randomA = Math.random().toString(36).slice(2, 10);
  const randomB = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${randomA}-${randomB}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to hidden textarea copy below.
    }
  }

  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export interface AvatarCrop {
  srcX: number;
  srcY: number;
  srcWidth: number;
  srcHeight: number;
}

export interface LegacyAvatarCrop {
  zoom: number;
  offsetX: number;
  offsetY: number;
  fullImage?: boolean;
}

export type AvatarCropValue = AvatarCrop | LegacyAvatarCrop;

export function isLegacyAvatarCrop(crop: AvatarCropValue): crop is LegacyAvatarCrop {
  return "zoom" in crop;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function normalizeAvatarCropValue(value: unknown): AvatarCropValue | null {
  if (typeof value === "string") {
    return parseAvatarCropJson(value);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (
    isFiniteNumber(record.srcX) &&
    isFiniteNumber(record.srcY) &&
    isFiniteNumber(record.srcWidth) &&
    isFiniteNumber(record.srcHeight) &&
    record.srcWidth > 0 &&
    record.srcHeight > 0 &&
    record.srcX >= 0 &&
    record.srcY >= 0 &&
    record.srcX + record.srcWidth <= 1.001 &&
    record.srcY + record.srcHeight <= 1.001
  ) {
    return {
      srcX: record.srcX,
      srcY: record.srcY,
      srcWidth: record.srcWidth,
      srcHeight: record.srcHeight,
    };
  }

  if (
    isFiniteNumber(record.zoom) &&
    record.zoom > 0 &&
    isFiniteNumber(record.offsetX) &&
    isFiniteNumber(record.offsetY)
  ) {
    const legacy: LegacyAvatarCrop = {
      zoom: record.zoom,
      offsetX: record.offsetX,
      offsetY: record.offsetY,
    };
    if (typeof record.fullImage === "boolean") {
      legacy.fullImage = record.fullImage;
    }
    return legacy;
  }

  return null;
}

export function parseAvatarCropJson(raw: string | null | undefined): AvatarCropValue | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return normalizeAvatarCropValue(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function getAvatarCropStyle(crop: AvatarCropValue | null | undefined): CSSProperties {
  if (!crop) return {};

  if (isLegacyAvatarCrop(crop)) {
    const isIdentity = crop.zoom === 1 && crop.offsetX === 0 && crop.offsetY === 0;
    const transform = isIdentity ? undefined : `scale(${crop.zoom}) translate(${crop.offsetX}%, ${crop.offsetY}%)`;

    if (crop.fullImage) {
      return transform ? { objectFit: "contain", transform } : { objectFit: "contain" };
    }
    return transform ? { transform } : {};
  }

  if (!(crop.srcWidth > 0 && crop.srcHeight > 0)) {
    return {};
  }

  return {
    position: "absolute",
    width: `${100 / crop.srcWidth}%`,
    height: `${100 / crop.srcHeight}%`,
    left: `${(-crop.srcX / crop.srcWidth) * 100 || 0}%`,
    top: `${(-crop.srcY / crop.srcHeight) * 100 || 0}%`,
    maxWidth: "none",
    maxHeight: "none",
    objectFit: "fill",
  };
}
