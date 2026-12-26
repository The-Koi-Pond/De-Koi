import { useEffect, useState, type CSSProperties } from "react";
import { resolveManagedLocalAssetUrl } from "../../../../../shared/api/local-file-api";

interface CrossfadeBackgroundState {
  activeSlot: "a" | "b";
  slots: {
    a: string | null;
    b: string | null;
  };
}

function clampBackgroundBlur(blurPx: number | undefined): number {
  if (typeof blurPx !== "number" || !Number.isFinite(blurPx)) return 0;
  return Math.min(24, Math.max(0, blurPx));
}

function buildLayerStyle(url: string | null, visible: boolean, safeBlurPx: number): CSSProperties {
  const style: CSSProperties = {
    opacity: visible && url ? 1 : 0,
    backgroundImage: url ? `url("${url}")` : undefined,
  };
  if (safeBlurPx > 0) {
    style.filter = `blur(${safeBlurPx}px)`;
    style.transform = `scale(${1 + safeBlurPx / 120})`;
  }
  return style;
}

function CrossfadeBackground({ url, blurPx }: { url: string | null; blurPx?: number }) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [layers, setLayers] = useState<CrossfadeBackgroundState>({
    activeSlot: "a",
    slots: { a: null, b: null },
  });

  useEffect(() => {
    let cancelled = false;
    setResolvedUrl(null);
    if (!url) return undefined;

    void resolveManagedLocalAssetUrl(url).then(
      (resolved) => {
        if (!cancelled) setResolvedUrl(resolved ?? null);
      },
      () => {
        if (!cancelled) setResolvedUrl(null);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    setLayers((current) => {
      if (!resolvedUrl) {
        if (!current.slots.a && !current.slots.b) return current;
        return { activeSlot: "a", slots: { a: null, b: null } };
      }

      const activeUrl = current.slots[current.activeSlot];
      if (activeUrl === resolvedUrl) return current;

      const nextSlot = current.activeSlot === "a" ? "b" : "a";
      return {
        activeSlot: nextSlot,
        slots: {
          ...current.slots,
          [nextSlot]: resolvedUrl,
        },
      };
    });
  }, [resolvedUrl]);

  const safeBlurPx = clampBackgroundBlur(blurPx);
  const layerClassName =
    "mari-background pointer-events-none absolute inset-0 z-0 bg-cover bg-center bg-no-repeat transition-opacity duration-700 ease-in-out";

  return (
    <>
      <div
        aria-hidden="true"
        className={layerClassName}
        style={buildLayerStyle(layers.slots.a, layers.activeSlot === "a", safeBlurPx)}
      />
      <div
        aria-hidden="true"
        className={layerClassName}
        style={buildLayerStyle(layers.slots.b, layers.activeSlot === "b", safeBlurPx)}
      />
    </>
  );
}

export function RoleplayBackgroundLayer({
  activeChatId,
  chatBackground,
  blurPx,
}: {
  activeChatId: string;
  chatBackground: string | null;
  blurPx?: number;
}) {
  return <CrossfadeBackground key={activeChatId} url={chatBackground} blurPx={blurPx} />;
}
