import type { CSSProperties } from "react";
import {
  DEFAULT_TRACKER_CARD_ACCENT,
  getTrackerCardCssVariableStyle,
  getTrackerCardStyleVars,
  type TrackerCardCssVariableStyle,
} from "../../../../shared/lib/tracker-card-colors";
import type { TrackerProfilePalette } from "./tracker-profile-colors";

export function withTrackerProfileStyle(palette: TrackerProfilePalette, background?: string): CSSProperties {
  const vars = getTrackerCardStyleVars({ palette, background });
  const style: TrackerCardCssVariableStyle = {
    ...getTrackerCardCssVariableStyle({ vars, prefix: "--tracker-profile" }),
    "--tracker-profile-dialogue": vars.accent,
    "--tracker-inline-foreground": vars.text,
    "--tracker-inline-muted": vars.mutedText,
    "--tracker-inline-number": vars.numberText,
    "--tracker-inline-rule": vars.rowRule,
  };

  if (palette.accent !== DEFAULT_TRACKER_CARD_ACCENT) {
    style["--primary"] = palette.accent;
  }

  return style as CSSProperties;
}
