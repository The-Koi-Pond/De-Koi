import type { ImgHTMLAttributes } from "react";

import { cn } from "../../lib/utils";

type TrackerPanelIconProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "height" | "src" | "width"> & {
  size?: number | string;
  strokeWidth?: number;
};

export function TrackerPanelIcon({
  size = "1em",
  strokeWidth: _strokeWidth,
  className,
  style,
  draggable = false,
  ...rest
}: TrackerPanelIconProps) {
  const iconSize = typeof size === "number" ? `${size}px` : size;

  return (
    <img
      src="/icons/tracker-panel-rpg-icon.svg"
      alt=""
      aria-hidden="true"
      draggable={draggable}
      className={cn("inline-block shrink-0 select-none", className)}
      style={{ height: iconSize, width: iconSize, ...style }}
      {...rest}
    />
  );
}
