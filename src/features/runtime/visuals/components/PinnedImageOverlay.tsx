import { Download, Move, X } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useGalleryStore } from "../../../../shared/stores/gallery.store";
import type { ChatImage } from "../../../../shared/types/gallery";

interface PinnedImageOverlayProps {
  activeChatId: string | null | undefined;
}

interface DragOrigin {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

interface ResizeOrigin {
  pointerId: number;
  startX: number;
  startY: number;
  originWidth: number;
  originHeight: number;
}

function getInitialCardGeometry(index: number): { x: number; y: number; width: number; height: number } {
  if (typeof window === "undefined") {
    return { x: 40 + index * 20, y: 40 + index * 20, width: 400, height: 400 };
  }

  const size =
    window.innerWidth < 640
      ? Math.max(150, Math.floor(Math.min(window.innerWidth - 32, window.innerHeight * 0.5)))
      : 400;

  const maxX = Math.max(0, window.innerWidth - 48);
  const maxY = Math.max(0, window.innerHeight - 48);
  const centeredX = Math.round((window.innerWidth - size) / 2) + index * 20;
  const centeredY = Math.round((window.innerHeight - size) / 2) + index * 20;

  return {
    x: Math.max(0, Math.min(maxX, centeredX)),
    y: Math.max(0, Math.min(maxY, centeredY)),
    width: size,
    height: size,
  };
}

function PinnedImageCard({
  image,
  index,
  onUnpin,
}: {
  image: ChatImage;
  index: number;
  onUnpin: (imageId: string) => void;
}) {
  const [geometry, setGeometry] = useState(() => getInitialCardGeometry(index));
  const dragRef = useRef<DragOrigin | null>(null);
  const resizeRef = useRef<ResizeOrigin | null>(null);

  const handleDragPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if ((event.target as HTMLElement).closest("a, button")) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: geometry.x,
      originY: geometry.y,
    };
  };

  const handleDragPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;

    const maxX = Math.max(0, window.innerWidth - 48);
    const maxY = Math.max(0, window.innerHeight - 48);
    const nextX = Math.max(0, Math.min(maxX, drag.originX + (event.clientX - drag.startX)));
    const nextY = Math.max(0, Math.min(maxY, drag.originY + (event.clientY - drag.startY)));

    setGeometry((prev) => ({ ...prev, x: nextX, y: nextY }));
  };

  const handleDragPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);

    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originWidth: geometry.width,
      originHeight: geometry.height,
    };
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || event.pointerId !== resize.pointerId) return;

    const maxWidth = Math.max(150, window.innerWidth - 16);
    const maxHeight = Math.max(150, window.innerHeight - 16);
    const nextWidth = Math.max(150, Math.min(maxWidth, resize.originWidth + (event.clientX - resize.startX)));
    const nextHeight = Math.max(150, Math.min(maxHeight, resize.originHeight + (event.clientY - resize.startY)));

    setGeometry((prev) => ({ ...prev, width: nextWidth, height: nextHeight }));
  };

  const handleResizePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || event.pointerId !== resize.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    resizeRef.current = null;
  };

  const label = image.prompt || "Gallery Image";

  return (
    <div
      className="fixed z-[110] flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--popover)]/95 shadow-2xl backdrop-blur-md"
      style={{
        left: `${geometry.x}px`,
        top: `${geometry.y}px`,
        width: `${geometry.width}px`,
        height: `${geometry.height}px`,
      }}
    >
      <div
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerEnd}
        onPointerCancel={handleDragPointerEnd}
        className="flex shrink-0 cursor-move touch-none select-none items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--card)]/90 px-2.5 py-1.5"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Move size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          <span className="truncate text-xs font-medium text-[var(--foreground)]" title={label}>
            {label}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <a
            href={image.url}
            download
            aria-label="Download image"
            title="Download image"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Download size="0.75rem" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={() => onUnpin(image.id)}
            aria-label="Unpin image"
            title="Unpin image"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/20 p-1">
        <img src={image.url} alt={label} draggable={false} className="h-full w-full select-none object-contain" />

        <div
          role="presentation"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerEnd}
          onPointerCancel={handleResizePointerEnd}
          className="absolute right-0 bottom-0 flex h-5 w-5 cursor-nwse-resize touch-none items-end justify-end p-0.5 text-[var(--muted-foreground)]/70 transition-colors hover:text-[var(--foreground)]"
          title="Drag to resize"
        >
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            <path d="M11 1L1 11H11V1Z" fill="currentColor" />
          </svg>
        </div>
      </div>
    </div>
  );
}

export function PinnedImageOverlay({ activeChatId }: PinnedImageOverlayProps) {
  const pinnedImages = useGalleryStore((state) => state.pinnedImages);
  const unpinImage = useGalleryStore((state) => state.unpinImage);

  if (!activeChatId) return null;

  const chatImages = pinnedImages.filter((image) => image.chatId === activeChatId);
  if (chatImages.length === 0) return null;

  return (
    <>
      {chatImages.map((image, index) => (
        <PinnedImageCard key={image.id} image={image} index={index} onUnpin={unpinImage} />
      ))}
    </>
  );
}
