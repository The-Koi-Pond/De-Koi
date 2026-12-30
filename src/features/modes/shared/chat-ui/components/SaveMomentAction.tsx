import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { BookmarkPlus, Loader2, Paintbrush } from "lucide-react";

import { cn } from "../../../../../shared/lib/utils";
import { useGalleryStore } from "../../../../../shared/stores/gallery.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  buildSaveMomentMenuItems,
  type SaveMomentDestination,
  type SaveMomentMenuItem,
  type SaveMomentMenuItemId,
  type SaveMomentSource,
} from "../lib/save-moment";

interface IllustrateMomentActionProps {
  source: SaveMomentSource;
  onIllustrateMoment: (source: SaveMomentSource) => void | Promise<void>;
  buttonClassName?: string;
  iconSize?: string | number;
  tabIndex?: number;
}

export function IllustrateMomentAction({
  source,
  onIllustrateMoment,
  buttonClassName,
  iconSize = "0.75rem",
  tabIndex,
}: IllustrateMomentActionProps) {
  const isIllustrating = useGalleryStore((state) => state.illustratingChatIds.includes(source.chatId));
  const runIllustration = useGalleryStore((state) => state.runIllustration);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (isIllustrating) return;
    void runIllustration(source.chatId, () => onIllustrateMoment(source)).catch(() => undefined);
  };

  const label = isIllustrating ? "Illustrating this message" : "Illustrate this message";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isIllustrating}
      aria-busy={isIllustrating}
      aria-label={label}
      title={label}
      tabIndex={tabIndex}
      className={cn(
        "inline-flex items-center justify-center disabled:cursor-wait disabled:opacity-60",
        buttonClassName,
      )}
    >
      {isIllustrating ? (
        <Loader2 size={iconSize} className="animate-spin" aria-hidden="true" />
      ) : (
        <Paintbrush size={iconSize} aria-hidden="true" />
      )}
    </button>
  );
}

interface SaveMomentActionProps {
  source: SaveMomentSource;
  onCreateSummaryDraft?: (source: SaveMomentSource) => void;
  onCloneSceneFromHere?: (messageId: string) => void;
  destinations?: readonly SaveMomentDestination[];
  onDestinationSelect?: (destinationId: string, source: SaveMomentSource) => void | Promise<void>;
  buttonClassName?: string;
  iconSize?: string | number;
  align?: "start" | "end";
  tabIndex?: number;
}

export function SaveMomentAction({
  source,
  onCreateSummaryDraft,
  onCloneSceneFromHere,
  destinations = [],
  onDestinationSelect,
  buttonClassName,
  iconSize = "0.75rem",
  align = "start",
  tabIndex,
}: SaveMomentActionProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openModal = useUIStore((state) => state.openModal);

  const items = useMemo(
    () =>
      buildSaveMomentMenuItems({
        canCreateSummaryDraft: Boolean(onCreateSummaryDraft),
        canBranch: false,
        canCloneScene: Boolean(onCloneSceneFromHere),
        canDraftLore: true,
        destinations,
      }),
    [destinations, onCloneSceneFromHere, onCreateSummaryDraft],
  );

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || containerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  const handleSelectItem = (item: SaveMomentMenuItem, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setOpen(false);
    const itemId: SaveMomentMenuItemId = item.id;

    if (itemId === "chat-summary") {
      onCreateSummaryDraft?.(source);
      return;
    }

    if (itemId === "lore-draft") {
      openModal("save-moment-lore-draft", { source: { ...source } });
      return;
    }

    if (itemId === "clone-scene") {
      onCloneSceneFromHere?.(source.messageId);
      return;
    }

    if (item.destinationId) {
      void onDestinationSelect?.(item.destinationId, source);
    }
  };

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-label="Remember this..."
        title="Remember this..."
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={tabIndex}
        className={buttonClassName}
      >
        <BookmarkPlus size={iconSize} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Remember this..."
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute bottom-full z-[70] mb-1.5 flex min-w-[12rem] flex-col gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 text-[var(--card-foreground)] shadow-2xl",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={(event) => handleSelectItem(item, event)}
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
