import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Bot, ChevronDown, ChevronRight, EyeOff, User } from "lucide-react";
import { cn, type AvatarCropValue } from "../../../../../../shared/lib/utils";
import type { RoleplayAvatarStyle } from "../../../../../../shared/stores/ui.store";
import { subscribeMergedMessageCycle } from "../../lib/merged-message-cycle-clock";
import { ResolvedAvatarImage } from "../ResolvedAvatarImage";

export const MERGED_FALLBACK_NAME_COLORS = ["#c084fc", "#f472b6", "#fb923c", "#4ade80", "#60a5fa", "#facc15"] as const;

export interface MergedAvatarEntry {
  characterId: string;
  name: string;
  avatarUrl: string;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: AvatarCropValue | null;
}

export function getNameColorStyle(color?: string | null): CSSProperties | undefined {
  if (!color) return undefined;
  if (color.startsWith("linear-gradient")) {
    return {
      background: color,
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
      display: "inline-block",
    };
  }
  return { color };
}

export function useMergedIdentityCycle({
  enabled,
  nameCount,
  avatarCount,
}: {
  enabled: boolean;
  nameCount: number;
  avatarCount: number;
}) {
  const [identityEl, setIdentityEl] = useState<HTMLElement | null>(null);
  const avatarRefs = useRef<Array<HTMLImageElement | null>>([]);
  const avatarTailRefs = useRef<Array<HTMLImageElement | null>>([]);

  const setIdentityBlockRef = useCallback((node: HTMLElement | null) => {
    setIdentityEl(node);
  }, []);

  const setAvatarRef = useCallback((index: number) => {
    return (node: HTMLImageElement | null) => {
      avatarRefs.current[index] = node;
    };
  }, []);

  const setAvatarTailRef = useCallback((index: number) => {
    return (node: HTMLImageElement | null) => {
      avatarTailRefs.current[index] = node;
    };
  }, []);

  useEffect(() => {
    avatarRefs.current.length = avatarCount;
    avatarTailRefs.current.length = avatarCount;
  }, [avatarCount]);

  useEffect(() => {
    if (!enabled || (nameCount <= 1 && avatarCount <= 1) || !identityEl) {
      return;
    }

    let active = true;
    let unsubscribe: (() => void) | null = null;

    const applyTick = (tick: number) => {
      if (!active || document.visibilityState === "hidden") return;

      if (nameCount > 1) {
        const activeNameIdx = tick % nameCount;
        const spans = identityEl.querySelectorAll<HTMLElement>("[data-cycle-name]");
        spans.forEach((span, idx) => {
          span.style.opacity = idx === activeNameIdx ? "1" : "0";
        });
      }

      if (avatarCount > 1) {
        const activeAvatarIdx = tick % avatarCount;
        avatarRefs.current.forEach((node, idx) => {
          if (node) node.style.opacity = idx === activeAvatarIdx ? "1" : "0";
        });
        avatarTailRefs.current.forEach((node, idx) => {
          if (node) node.style.opacity = idx === activeAvatarIdx ? "1" : "0";
        });
      }
    };

    const ensureSubscribed = () => {
      if (!active || unsubscribe) return;
      unsubscribe = subscribeMergedMessageCycle(applyTick);
    };

    const ensureUnsubscribed = () => {
      if (!unsubscribe) return;
      unsubscribe();
      unsubscribe = null;
    };

    if (typeof IntersectionObserver === "undefined") {
      ensureSubscribed();
      return () => {
        active = false;
        ensureUnsubscribed();
      };
    }

    const observer = new IntersectionObserver((entries) => {
      if (!active) return;
      const isVisible = entries.some((entry) => entry.isIntersecting);
      if (isVisible) {
        ensureSubscribed();
      } else {
        ensureUnsubscribed();
      }
    });

    observer.observe(identityEl);

    return () => {
      active = false;
      observer.disconnect();
      ensureUnsubscribed();
    };
  }, [avatarCount, enabled, identityEl, nameCount]);

  return { setIdentityBlockRef, setAvatarRef, setAvatarTailRef };
}

export function HiddenFromAIBadge({
  isHiddenFromAI,
  collapseHiddenMessages,
  isHiddenCollapsed,
  onToggleExpand,
}: {
  isHiddenFromAI: boolean;
  collapseHiddenMessages: boolean;
  isHiddenCollapsed: boolean;
  onToggleExpand: () => void;
}) {
  if (!isHiddenFromAI) return null;

  if (collapseHiddenMessages) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleExpand();
        }}
        aria-label={isHiddenCollapsed ? "Expand hidden message" : "Collapse hidden message"}
        aria-expanded={!isHiddenCollapsed}
        title={isHiddenCollapsed ? "Expand hidden message" : "Collapse hidden message"}
        className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-amber-400 transition-colors hover:bg-amber-500/20"
      >
        {isHiddenCollapsed ? (
          <ChevronRight size="0.6875rem" aria-hidden="true" />
        ) : (
          <ChevronDown size="0.6875rem" aria-hidden="true" />
        )}
        <EyeOff size="0.6875rem" aria-hidden="true" />
        <span>Hidden from AI</span>
      </button>
    );
  }

  return (
    <span
      title="Hidden from AI"
      className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-amber-400"
    >
      <EyeOff size="0.6875rem" aria-hidden="true" />
      <span>Hidden from AI</span>
    </span>
  );
}

export function MergedCyclingName({
  names,
  displayName,
  colors,
  setIdentityBlockRef,
  className,
}: {
  names: string[];
  displayName: string;
  colors: string[];
  setIdentityBlockRef: (node: HTMLElement | null) => void;
  className?: string;
}) {
  if (names.length <= 1) {
    return (
      <span
        className={cn("mari-message-name cursor-default font-semibold", className)}
        style={getNameColorStyle(colors[0])}
      >
        {displayName}
      </span>
    );
  }

  return (
    <span
      ref={setIdentityBlockRef}
      title={displayName}
      className={cn("mari-message-name relative inline-grid cursor-default font-semibold", className)}
    >
      {names.map((name, idx) => (
        <span
          key={`${name}-${idx}`}
          data-cycle-name="true"
          className="col-start-1 row-start-1 transition-opacity duration-500"
          style={{
            opacity: idx === 0 ? 1 : 0,
            ...getNameColorStyle(colors[idx] ?? MERGED_FALLBACK_NAME_COLORS[idx % MERGED_FALLBACK_NAME_COLORS.length]),
          }}
        >
          {name}
        </span>
      ))}
    </span>
  );
}

interface CompactAvatarChipProps {
  isUser: boolean;
  isMerged: boolean;
  displayName: string;
  avatarUrl: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: AvatarCropValue | null;
  mergedAvatars: MergedAvatarEntry[];
  setAvatarRef: (index: number) => (node: HTMLImageElement | null) => void;
  shape: "circle" | "rectangle";
  sizeStyle?: CSSProperties;
  className?: string;
  onAvatarClick?: () => void;
}

export function CompactAvatarChip({
  isUser,
  isMerged,
  displayName,
  avatarUrl,
  avatarFilePath,
  avatarFilename,
  avatarCrop,
  mergedAvatars,
  setAvatarRef,
  shape,
  sizeStyle,
  className,
  onAvatarClick,
}: CompactAvatarChipProps) {
  const shapeClass = shape === "rectangle" ? "rounded-lg" : "rounded-full";
  const hasMerged = isMerged && mergedAvatars.length > 0;
  const hasClickableAvatar = Boolean(avatarUrl || hasMerged);

  const fallbackInitial = !isUser && !isMerged ? displayName.trim().charAt(0).toUpperCase() : "";

  const content = hasMerged ? (
    <div className="relative h-full w-full overflow-hidden">
      {mergedAvatars.map((entry, idx) => (
        <ResolvedAvatarImage
          key={`${entry.characterId}-${idx}`}
          ref={setAvatarRef(idx)}
          src={entry.avatarUrl}
          avatarFilePath={entry.avatarFilePath}
          avatarFilename={entry.avatarFilename}
          crop={entry.avatarCrop ?? null}
          alt={entry.name}
          thumbnailSize={96}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
          style={{ opacity: idx === 0 ? 1 : 0 }}
        />
      ))}
    </div>
  ) : avatarUrl ? (
    <div className="relative h-full w-full overflow-hidden">
      <ResolvedAvatarImage
        src={avatarUrl}
        avatarFilePath={avatarFilePath}
        avatarFilename={avatarFilename}
        crop={avatarCrop ?? null}
        alt={displayName}
        thumbnailSize={96}
        className="h-full w-full object-cover"
      />
    </div>
  ) : isUser ? (
    <User size="1rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
  ) : fallbackInitial ? (
    <span className="text-xs font-bold text-[var(--foreground)]">{fallbackInitial}</span>
  ) : (
    <Bot size="1rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
  );

  if (hasClickableAvatar && onAvatarClick) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onAvatarClick();
        }}
        aria-label={`View ${displayName} avatar`}
        style={sizeStyle}
        className={cn(
          "relative flex shrink-0 cursor-pointer items-center justify-center overflow-hidden border border-[var(--border)]/60 bg-[var(--secondary)] transition-transform hover:scale-[1.03]",
          shapeClass,
          className,
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      style={sizeStyle}
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border border-[var(--border)]/60 bg-[var(--secondary)]",
        shapeClass,
        className,
      )}
    >
      {content}
    </div>
  );
}

interface RoleplayPanelAvatarProps {
  isUser: boolean;
  isMerged: boolean;
  displayName: string;
  avatarUrl: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  mergedAvatars: MergedAvatarEntry[];
  setAvatarRef: (index: number) => (node: HTMLImageElement | null) => void;
  setAvatarTailRef: (index: number) => (node: HTMLImageElement | null) => void;
  roleplayBubbleBg: string;
  onAvatarClick?: () => void;
}

export function RoleplayPanelAvatar({
  isUser,
  isMerged,
  displayName,
  avatarUrl,
  avatarFilePath,
  avatarFilename,
  mergedAvatars,
  setAvatarRef,
  setAvatarTailRef,
  roleplayBubbleBg,
  onAvatarClick,
}: RoleplayPanelAvatarProps) {
  const hasMerged = isMerged && mergedAvatars.length > 0;
  const hasImage = Boolean(avatarUrl || hasMerged);
  const fallbackInitial = !isUser && !isMerged ? displayName.trim().charAt(0).toUpperCase() : "";

  const panelWidthStyle: CSSProperties = {
    width: "calc(5.25rem * var(--roleplay-avatar-scale, 1))",
  };

  if (!hasImage) {
    return (
      <div
        style={panelWidthStyle}
        className="rpg-avatar-panel flex shrink-0 items-center justify-center bg-[var(--secondary)]/60"
      >
        {isUser ? (
          <User size="1.5rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
        ) : fallbackInitial ? (
          <span className="text-lg font-bold text-[var(--foreground)]">{fallbackInitial}</span>
        ) : (
          <Bot size="1.5rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onAvatarClick?.();
      }}
      aria-label={`View ${displayName} avatar`}
      style={panelWidthStyle}
      className="rpg-avatar-panel relative shrink-0 cursor-pointer self-stretch overflow-hidden text-left focus:outline-none"
    >
      <div className="rpg-avatar-panel-stack relative h-full w-full overflow-hidden">
        <div className="rpg-avatar-panel-media relative h-full w-full">
          {hasMerged ? (
            mergedAvatars.map((entry, idx) => (
              <ResolvedAvatarImage
                key={`panel-${entry.characterId}-${idx}`}
                ref={setAvatarRef(idx)}
                src={entry.avatarUrl}
                avatarFilePath={entry.avatarFilePath}
                avatarFilename={entry.avatarFilename}
                crop={null}
                alt={entry.name}
                thumbnailSize={256}
                className="absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500"
                style={{ opacity: idx === 0 ? 1 : 0 }}
              />
            ))
          ) : (
            <ResolvedAvatarImage
              src={avatarUrl}
              avatarFilePath={avatarFilePath}
              avatarFilename={avatarFilename}
              crop={null}
              alt={displayName}
              thumbnailSize={256}
              className="h-full w-full object-cover object-top"
            />
          )}
        </div>
        <div className="rpg-avatar-panel-tail pointer-events-none absolute inset-0" aria-hidden="true">
          {hasMerged ? (
            mergedAvatars.map((entry, idx) => (
              <ResolvedAvatarImage
                key={`tail-${entry.characterId}-${idx}`}
                ref={setAvatarTailRef(idx)}
                src={entry.avatarUrl}
                avatarFilePath={entry.avatarFilePath}
                avatarFilename={entry.avatarFilename}
                crop={null}
                alt=""
                aria-hidden="true"
                thumbnailSize={128}
                className="rpg-avatar-panel-tail-image absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500"
                style={{ opacity: idx === 0 ? 1 : 0 }}
              />
            ))
          ) : (
            <ResolvedAvatarImage
              src={avatarUrl}
              avatarFilePath={avatarFilePath}
              avatarFilename={avatarFilename}
              crop={null}
              alt=""
              aria-hidden="true"
              thumbnailSize={128}
              className="rpg-avatar-panel-tail-image h-full w-full object-cover object-top"
            />
          )}
        </div>
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8"
          style={{
            background: `linear-gradient(to bottom, transparent, ${roleplayBubbleBg})`,
          }}
          aria-hidden="true"
        />
      </div>
    </button>
  );
}

export function getRoleplayCompactAvatarSizeStyle(style: RoleplayAvatarStyle): CSSProperties {
  if (style === "rectangles") {
    return {
      width: "calc(2.5rem * var(--roleplay-avatar-scale, 1))",
      height: "calc(3.25rem * var(--roleplay-avatar-scale, 1))",
    };
  }
  return {
    width: "calc(2.5rem * var(--roleplay-avatar-scale, 1))",
    height: "calc(2.5rem * var(--roleplay-avatar-scale, 1))",
  };
}
