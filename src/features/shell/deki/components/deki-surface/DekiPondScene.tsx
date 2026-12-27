import type { CSSProperties } from "react";
import { DEKI_HAPPY_HOP_MS, getDekiSceneMood, type DekiSceneMood } from "../../lib/deki-scene";
import { cn } from "../../../../../shared/lib/utils";

type DekiPondSceneProps = {
  sending: boolean;
  justReplied: boolean;
};

export function DekiPondScene({ sending, justReplied }: DekiPondSceneProps) {
  const mood: DekiSceneMood = getDekiSceneMood({ sending, justReplied });
  const sceneStyle = { "--deki-hop": `${DEKI_HAPPY_HOP_MS}ms` } as CSSProperties;

  return (
    <div
      className={cn(
        "deki-pond-scene mx-auto select-none",
        mood === "thinking" && "deki-pond-scene-thinking",
        mood === "happy" && "deki-pond-scene-happy",
      )}
      style={sceneStyle}
      data-mood={mood}
      aria-hidden="true"
    >
      <div className="deki-pond-water" />
      <div className="deki-pond-ripple" />
      <div className="deki-pond-ripple deki-pond-ripple-late" />
      <div className="deki-pond-deki">
        <img src="/deki.svg" alt="" draggable={false} />
      </div>
      <div className="deki-pond-water deki-pond-water-front" />
      <img src="/deki-lily-pad.svg" alt="" className="deki-pond-lily" draggable={false} />
      <img src="/deki-lily-pad.svg" alt="" className="deki-pond-lily deki-pond-lily-right" draggable={false} />
      {mood === "thinking" && (
        <div className="deki-pond-bubbles">
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  );
}
