import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ImgHTMLAttributes,
  type ReactEventHandler,
  type Ref,
} from "react";

import {
  avatarFileUrlFromPath,
  avatarThumbnailFileUrlFromPath,
  canGenerateAvatarThumbnail,
  resolveAvatarFileUrl,
  resolveAvatarThumbnailFileUrl,
} from "../../api/local-file-api";
import { cn, getAvatarCropStyle, isLegacyAvatarCrop, normalizeAvatarCropValue, type AvatarCrop } from "../../lib/utils";

export type AvatarImageSizeHint = 64 | 96 | 128 | 256;

const RESOLVED_AVATAR_CACHE_LIMIT = 128;
const MISSING_AVATAR_SRC = Symbol("missing-avatar-src");
const resolvedAvatarSrcCache = new Map<string, string | typeof MISSING_AVATAR_SRC>();

function readCachedAvatarSrc(key: string): { hit: true; value: string | null } | { hit: false } {
  if (!resolvedAvatarSrcCache.has(key)) return { hit: false };
  const entry = resolvedAvatarSrcCache.get(key)!;
  resolvedAvatarSrcCache.delete(key);
  resolvedAvatarSrcCache.set(key, entry);
  return { hit: true, value: entry === MISSING_AVATAR_SRC ? null : entry };
}

function writeCachedAvatarSrc(key: string, value: string | null) {
  resolvedAvatarSrcCache.delete(key);
  resolvedAvatarSrcCache.set(key, value ?? MISSING_AVATAR_SRC);
  while (resolvedAvatarSrcCache.size > RESOLVED_AVATAR_CACHE_LIMIT) {
    const oldestKey = resolvedAvatarSrcCache.keys().next().value;
    if (oldestKey === undefined) break;
    resolvedAvatarSrcCache.delete(oldestKey);
  }
}

function isFilesystemPath(value: string): boolean {
  return (
    /^[a-z]:[\\/]/i.test(value) ||
    value.startsWith("//") ||
    value.startsWith("\\\\") ||
    /^\/(?:Users|home|var|data|tmp|opt|private)(?:\/|$)/.test(value)
  );
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

function computeSourceRectCropStyle(image: HTMLImageElement, crop: AvatarCrop): CSSProperties | null {
  const parent = image.parentElement;
  if (!parent) return null;
  const parentRect = parent.getBoundingClientRect();
  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;
  if (parentRect.width <= 0 || parentRect.height <= 0 || naturalWidth <= 0 || naturalHeight <= 0) {
    return null;
  }

  const cropPixelWidth = crop.srcWidth * naturalWidth;
  const cropPixelHeight = crop.srcHeight * naturalHeight;
  if (cropPixelWidth <= 0 || cropPixelHeight <= 0) {
    return null;
  }

  const scale = Math.max(parentRect.width / cropPixelWidth, parentRect.height / cropPixelHeight);
  const renderedWidth = naturalWidth * scale;
  const renderedHeight = naturalHeight * scale;
  const offsetX = (parentRect.width - cropPixelWidth * scale) / 2;
  const offsetY = (parentRect.height - cropPixelHeight * scale) / 2;
  const left = offsetX - crop.srcX * renderedWidth;
  const top = offsetY - crop.srcY * renderedHeight;

  return {
    position: "absolute",
    width: `${renderedWidth}px`,
    height: `${renderedHeight}px`,
    left: `${left}px`,
    top: `${top}px`,
    maxWidth: "none",
    maxHeight: "none",
    objectFit: "fill",
  };
}

interface ResolvedAvatarImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  crop?: unknown;
  thumbnailSize?: AvatarImageSizeHint;
  upgradeToFullResolution?: boolean;
  onResolvedSrc?: (src: string | null) => void;
}

export const ResolvedAvatarImage = forwardRef<HTMLImageElement, ResolvedAvatarImageProps>(function ResolvedAvatarImage(
  {
    src,
    avatarFilePath,
    avatarFilename,
    crop,
    thumbnailSize,
    upgradeToFullResolution = false,
    onResolvedSrc,
    loading,
    fetchPriority,
    onLoad,
    style,
    className,
    ...rest
  },
  forwardedRef,
) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const onResolvedSrcRef = useRef(onResolvedSrc);
  onResolvedSrcRef.current = onResolvedSrc;

  const hasManagedAvatar = Boolean(avatarFilename?.trim() || avatarFilePath?.trim());
  const effectiveThumbnailSize =
    thumbnailSize && canGenerateAvatarThumbnail(avatarFilename, avatarFilePath, src) ? thumbnailSize : undefined;

  const trimmedSrc = src?.trim() || null;
  const fallbackSrc = trimmedSrc && !(hasManagedAvatar && isFilesystemPath(trimmedSrc)) ? trimmedSrc : null;

  const syncFullSrc = hasManagedAvatar ? avatarFileUrlFromPath(avatarFilename, avatarFilePath) : null;
  const previewSrc = effectiveThumbnailSize
    ? avatarThumbnailFileUrlFromPath(avatarFilename, avatarFilePath, effectiveThumbnailSize, src)
    : null;

  const cacheKey = useMemo(
    () =>
      JSON.stringify([
        src ?? "",
        avatarFilename ?? "",
        avatarFilePath ?? "",
        effectiveThumbnailSize ?? "full",
        upgradeToFullResolution ? "upgrade" : "preview",
      ]),
    [src, avatarFilename, avatarFilePath, effectiveThumbnailSize, upgradeToFullResolution],
  );

  const resolveInitialSrc = () => {
    const cached = readCachedAvatarSrc(cacheKey);
    if (cached.hit) return cached.value ?? fallbackSrc;
    if (!effectiveThumbnailSize || upgradeToFullResolution) {
      return syncFullSrc ?? fallbackSrc;
    }
    return previewSrc ?? syncFullSrc ?? fallbackSrc;
  };

  const [imageSrc, setImageSrc] = useState<string | null>(resolveInitialSrc);

  useEffect(() => {
    const cached = readCachedAvatarSrc(cacheKey);
    if (cached.hit) {
      const next = cached.value ?? fallbackSrc;
      setImageSrc(next);
      onResolvedSrcRef.current?.(next);
      return;
    }

    if ((!effectiveThumbnailSize || upgradeToFullResolution) && syncFullSrc) {
      writeCachedAvatarSrc(cacheKey, syncFullSrc);
      setImageSrc(syncFullSrc);
      onResolvedSrcRef.current?.(syncFullSrc);
      return;
    }

    if (!effectiveThumbnailSize && !hasManagedAvatar) {
      setImageSrc(fallbackSrc);
      onResolvedSrcRef.current?.(fallbackSrc);
      return;
    }

    setImageSrc(
      !effectiveThumbnailSize || upgradeToFullResolution
        ? (syncFullSrc ?? previewSrc ?? fallbackSrc)
        : (previewSrc ?? syncFullSrc ?? fallbackSrc),
    );

    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let idleId: number | null = null;
    let timeoutId: number | null = null;

    const resolveAsync = async () => {
      if (cancelled) return;
      try {
        if (effectiveThumbnailSize && !upgradeToFullResolution) {
          const thumbUrl = await resolveAvatarThumbnailFileUrl(
            avatarFilename,
            avatarFilePath,
            effectiveThumbnailSize,
            src,
          );
          if (cancelled) return;
          if (thumbUrl) {
            writeCachedAvatarSrc(cacheKey, thumbUrl);
            setImageSrc(thumbUrl);
            onResolvedSrcRef.current?.(thumbUrl);
            return;
          }
        }

        if (hasManagedAvatar) {
          const fullUrl = await resolveAvatarFileUrl(avatarFilename, avatarFilePath);
          if (cancelled) return;
          writeCachedAvatarSrc(cacheKey, fullUrl ?? null);
          const next = fullUrl ?? fallbackSrc;
          setImageSrc(next);
          onResolvedSrcRef.current?.(next);
          return;
        }

        writeCachedAvatarSrc(cacheKey, fallbackSrc);
        setImageSrc(fallbackSrc);
        onResolvedSrcRef.current?.(fallbackSrc);
      } catch {
        if (cancelled) return;
        writeCachedAvatarSrc(cacheKey, null);
        setImageSrc(fallbackSrc);
        onResolvedSrcRef.current?.(fallbackSrc);
      }
    };

    const scheduleIdleResolve = () => {
      if (cancelled) return;
      if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(
          () => {
            idleId = null;
            void resolveAsync();
          },
          { timeout: 600 },
        );
      } else {
        timeoutId = window.setTimeout(() => {
          timeoutId = null;
          void resolveAsync();
        }, 80);
      }
    };

    const element = imgRef.current;
    if (effectiveThumbnailSize && element && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer?.disconnect();
            observer = null;
            scheduleIdleResolve();
          }
        },
        { rootMargin: "240px" },
      );
      observer.observe(element);
    } else if (effectiveThumbnailSize) {
      scheduleIdleResolve();
    } else {
      void resolveAsync();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (idleId !== null && typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    avatarFilename,
    avatarFilePath,
    cacheKey,
    effectiveThumbnailSize,
    fallbackSrc,
    hasManagedAvatar,
    previewSrc,
    src,
    syncFullSrc,
    upgradeToFullResolution,
  ]);

  const normalizedCrop = useMemo(() => normalizeAvatarCropValue(crop), [crop]);
  const sourceRectCrop = normalizedCrop && !isLegacyAvatarCrop(normalizedCrop) ? normalizedCrop : null;
  const legacyCropStyle = useMemo(
    () => (normalizedCrop && isLegacyAvatarCrop(normalizedCrop) ? getAvatarCropStyle(normalizedCrop) : undefined),
    [normalizedCrop],
  );

  const [sourceRectStyle, setSourceRectStyle] = useState<CSSProperties | null>(null);

  const recomputeSourceRectStyle = useCallback(() => {
    if (!sourceRectCrop || !imgRef.current) {
      setSourceRectStyle(null);
      return;
    }
    setSourceRectStyle(computeSourceRectCropStyle(imgRef.current, sourceRectCrop));
  }, [sourceRectCrop]);

  useLayoutEffect(() => {
    if (!sourceRectCrop) {
      setSourceRectStyle(null);
      return;
    }
    recomputeSourceRectStyle();
    const image = imgRef.current;
    if (!image || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      recomputeSourceRectStyle();
    });
    observer.observe(image);
    if (image.parentElement) {
      observer.observe(image.parentElement);
    }

    return () => observer.disconnect();
  }, [imageSrc, recomputeSourceRectStyle, sourceRectCrop]);

  const handleLoad: ReactEventHandler<HTMLImageElement> = (event) => {
    if (sourceRectCrop) {
      recomputeSourceRectStyle();
    }
    onLoad?.(event);
  };

  const setRefs = useCallback(
    (node: HTMLImageElement | null) => {
      imgRef.current = node;
      assignRef(forwardedRef, node);
    },
    [forwardedRef],
  );

  if (!imageSrc && !hasManagedAvatar) {
    return null;
  }

  const effectiveLoading =
    loading ?? (imageSrc && (imageSrc.startsWith("data:") || imageSrc.startsWith("blob:")) ? "eager" : "lazy");
  const effectiveFetchPriority =
    fetchPriority ?? (effectiveThumbnailSize && previewSrc && imageSrc === previewSrc ? "low" : undefined);

  const isPendingSourceRect = Boolean(sourceRectCrop && !sourceRectStyle);
  const mergedStyle: CSSProperties = {
    ...style,
    ...(legacyCropStyle ?? {}),
    ...(sourceRectStyle ?? {}),
    ...(!imageSrc || isPendingSourceRect ? { visibility: "hidden" } : {}),
  };

  return (
    <img
      ref={setRefs}
      src={imageSrc ?? undefined}
      loading={effectiveLoading}
      fetchPriority={effectiveFetchPriority}
      onLoad={handleLoad}
      className={className}
      style={mergedStyle}
      {...rest}
    />
  );
});

interface AvatarImageProps extends Omit<ResolvedAvatarImageProps, "className" | "style"> {
  className?: string;
  style?: CSSProperties;
  imageClassName?: string;
  imageStyle?: CSSProperties;
}

export function AvatarImage({ className, style, imageClassName, imageStyle, ...rest }: AvatarImageProps) {
  return (
    <span className={cn("relative block h-full w-full overflow-hidden", className)} style={style}>
      <ResolvedAvatarImage {...rest} className={cn("h-full w-full object-cover", imageClassName)} style={imageStyle} />
    </span>
  );
}
