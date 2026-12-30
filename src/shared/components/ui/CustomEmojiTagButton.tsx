import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Pencil, Repeat2, Smile, SmilePlus, Sticker, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { showPromptDialog } from "../../lib/app-dialogs";
import {
  readImageDimensions,
  slugifyCustomName,
  validateDimensionsForKind,
  type CustomKind,
  type CustomTagPatch,
} from "../../lib/custom-emoji";
import { cn } from "../../lib/utils";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";

interface CustomEmojiTagButtonProps {
  image: {
    id: string;
    url: string;
    filename?: string | null;
    customKind?: CustomKind | null;
    customName?: string | null;
  };
  onApply: (patch: CustomTagPatch) => void;
}

const ERROR_FLASH_MS = 1300;

function defaultNameFromFilename(filename?: string | null): string {
  if (!filename) return "";
  const stem = filename.replace(/\.[^.]+$/, "");
  return slugifyCustomName(stem);
}

export function CustomEmojiTagButton({ image, onApply }: CustomEmojiTagButtonProps) {
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [flashError, setFlashError] = useState(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (flashTimerRef.current !== null) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, []);

  const triggerErrorFlash = () => {
    if (!mountedRef.current) return;
    if (flashTimerRef.current !== null) {
      clearTimeout(flashTimerRef.current);
    }
    setFlashError(true);
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      if (mountedRef.current) {
        setFlashError(false);
      }
    }, ERROR_FLASH_MS);
  };

  const handleTagAs = async (kind: CustomKind, existingName?: string | null) => {
    let dimensions: { width: number; height: number };
    try {
      dimensions = await readImageDimensions(image.url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load this image to measure it.");
      triggerErrorFlash();
      return;
    }

    const validation = validateDimensionsForKind(dimensions.width, dimensions.height, kind);
    if (!validation.ok) {
      toast.error(validation.reason);
      triggerErrorFlash();
      return;
    }

    const kindLabel = kind === "emoji" ? "emoji" : "sticker";
    const suggested = existingName?.trim() || defaultNameFromFilename(image.filename);
    const raw = await showPromptDialog({
      title: kind === "emoji" ? "Name custom emoji" : "Name custom sticker",
      message: `Enter a short name for this ${kindLabel} (letters, numbers, underscores).`,
      defaultValue: suggested,
      placeholder: kind === "emoji" ? "happy_koi" : "wave_sticker",
      confirmLabel: "Save",
    });

    if (raw === null) return;
    const slug = slugifyCustomName(raw);
    if (!slug) {
      toast.error("Enter a name using letters or numbers.");
      return;
    }

    onApply({
      customKind: kind,
      customName: slug,
      width: dimensions.width,
      height: dimensions.height,
    });
  };

  const handleRename = async () => {
    const currentKind = image.customKind;
    if (!currentKind) return;

    const raw = await showPromptDialog({
      title: currentKind === "emoji" ? "Rename custom emoji" : "Rename custom sticker",
      message: "Enter a new name (letters, numbers, underscores).",
      defaultValue: image.customName ?? "",
      placeholder: currentKind === "emoji" ? "happy_koi" : "wave_sticker",
      confirmLabel: "Rename",
    });

    if (raw === null) return;
    const slug = slugifyCustomName(raw);
    if (!slug) {
      toast.error("Enter a name using letters or numbers.");
      return;
    }

    onApply({
      customKind: currentKind,
      customName: slug,
    });
  };

  const currentKind = image.customKind ?? null;
  const currentName = image.customName ?? null;
  const isTagged = Boolean(currentKind && currentName);

  const menuItems: ContextMenuItem[] =
    isTagged && currentKind
      ? [
          {
            label: "Rename",
            icon: <Pencil size="0.8125rem" />,
            onSelect: () => {
              void handleRename();
            },
          },
          {
            label: currentKind === "emoji" ? "Switch to sticker" : "Switch to emoji",
            icon: <Repeat2 size="0.8125rem" />,
            onSelect: () => {
              void handleTagAs(currentKind === "emoji" ? "sticker" : "emoji", currentName);
            },
          },
          {
            label: currentKind === "emoji" ? "Remove emoji" : "Remove sticker",
            icon: <Trash2 size="0.8125rem" />,
            destructive: true,
            onSelect: () => {
              onApply({ customKind: null, customName: null });
            },
          },
        ]
      : [
          {
            label: "Make emoji",
            icon: <Smile size="0.8125rem" />,
            onSelect: () => {
              void handleTagAs("emoji");
            },
          },
          {
            label: "Make sticker",
            icon: <Sticker size="0.8125rem" />,
            onSelect: () => {
              void handleTagAs("sticker");
            },
          },
        ];

  const handleOpenMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuPosition({ x: rect.left, y: rect.bottom + 4 });
  };

  const badgeLabel = isTagged
    ? currentKind === "sticker"
      ? `sticker:${currentName}:`
      : `:${currentName}:`
    : "Tag as emoji or sticker";

  return (
    <>
      {flashError && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 rounded-xl bg-red-500/15 ring-2 ring-inset ring-red-500"
        />
      )}

      <button
        type="button"
        onClick={handleOpenMenu}
        title={badgeLabel}
        aria-label={badgeLabel}
        aria-haspopup="menu"
        aria-expanded={menuPosition !== null}
        className={cn(
          "absolute left-1.5 top-1.5 z-10 inline-flex max-w-[calc(100%-0.75rem)] items-center gap-1 rounded-full px-2 py-1 text-[0.625rem] font-medium text-white shadow-sm backdrop-blur-sm transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
          isTagged
            ? "bg-black/75 opacity-100 hover:bg-black/90"
            : "bg-black/60 opacity-0 hover:bg-black/80 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100",
        )}
      >
        {isTagged ? (
          <>
            {currentKind === "sticker" ? (
              <Sticker size="0.75rem" className="shrink-0" aria-hidden="true" />
            ) : (
              <Smile size="0.75rem" className="shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{currentName}</span>
          </>
        ) : (
          <SmilePlus size="0.8125rem" aria-hidden="true" />
        )}
      </button>

      {menuPosition && (
        <ContextMenu x={menuPosition.x} y={menuPosition.y} items={menuItems} onClose={() => setMenuPosition(null)} />
      )}
    </>
  );
}
