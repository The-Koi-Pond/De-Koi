import type { CSSProperties } from "react";
import type { Persona } from "../../../../engine/contracts/types/persona";
import { getTrackerProfilePalette } from "./tracker-profile-colors";
import { withTrackerProfileStyle } from "./tracker-profile-style-vars";

export function getPersonaAmbienceStyle(
  persona: Persona | null | undefined,
  options?: { paintBackground?: boolean },
): CSSProperties {
  const palette = getTrackerProfilePalette(persona);
  const style = withTrackerProfileStyle(palette);

  if (options?.paintBackground === false) {
    delete style.background;
    delete style.backgroundBlendMode;
  }

  return style;
}

export function getPersonaInitial(persona: Pick<Persona, "name"> | null | undefined): string {
  const trimmed = (persona?.name ?? "").trim();
  if (!trimmed) return "P";

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value?.segment;
    if (first) return first.toUpperCase();
  }

  const firstChar = Array.from(trimmed)[0];
  return (firstChar || "P").toUpperCase();
}
