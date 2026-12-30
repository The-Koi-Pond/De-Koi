import { useEffect, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { BookOpen, Camera, Check, Copy, Power, Trash2, UserRound } from "lucide-react";

import type { Lorebook, LorebookCategory } from "../../../../../engine/contracts/types/lorebook";
import { resolveManagedLocalAssetThumbnailUrl } from "../../../../../shared/api/local-file-api";
import { cn } from "../../../../../shared/lib/utils";
import {
  CatalogRowActions,
  catalogRowActionsRowProps,
  type CatalogRowAction,
} from "../../../components/CatalogPanelControls";
import {
  LOREBOOK_CATEGORY_COLORS,
  LOREBOOK_PANEL_CATEGORIES,
  type LorebookPanelCategory,
} from "./lorebook-panel-config";
import { formatLorebookTokenBudget } from "./lorebook-panel-model";

interface LorebookRowProps {
  lorebook: Lorebook;
  enabled?: boolean;
  linkedName?: string | null;
  selectionMode: boolean;
  isSelected: boolean;
  draggable: boolean;
  isDragging: boolean;
  onOpen: (lorebookId: string) => void;
  onImageClick: (event: MouseEvent<HTMLButtonElement>, lorebookId: string) => void;
  onToggleSelection: (lorebookId: string) => void;
  onToggleEnabled: (lorebook: Lorebook) => void;
  onDuplicate: (lorebook: Lorebook) => void;
  onDelete: (lorebook: Lorebook) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, lorebookId: string) => void;
  onDragEnd: () => void;
}

function getCategoryMeta(category: LorebookPanelCategory) {
  return LOREBOOK_PANEL_CATEGORIES.find((entry) => entry.id === category);
}

export function LorebookRow({
  lorebook,
  enabled,
  linkedName,
  selectionMode,
  isSelected,
  draggable,
  isDragging,
  onOpen,
  onImageClick,
  onToggleSelection,
  onToggleEnabled,
  onDuplicate,
  onDelete,
  onDragStart,
  onDragEnd,
}: LorebookRowProps) {
  const [resolvedThumbnail, setResolvedThumbnail] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    const imagePath = lorebook.imagePath;
    if (!imagePath) return;
    let cancelled = false;
    void resolveManagedLocalAssetThumbnailUrl(imagePath, 64)
      .then((url) => {
        if (!cancelled) setResolvedThumbnail({ path: imagePath, url });
      })
      .catch(() => {
        if (!cancelled) setResolvedThumbnail({ path: imagePath, url: null });
      });
    return () => {
      cancelled = true;
    };
  }, [lorebook.imagePath]);

  const thumbnailUrl =
    lorebook.imagePath && resolvedThumbnail?.path === lorebook.imagePath ? resolvedThumbnail.url : null;

  const isEnabled = enabled ?? lorebook.enabled !== false;
  const categoryKey: LorebookCategory = lorebook.category || "uncategorized";
  const categoryMeta = getCategoryMeta(categoryKey);
  const CategoryIcon = categoryMeta?.icon ?? BookOpen;
  const typeLabel = categoryMeta?.label ?? "Other";
  const gradientClass = LOREBOOK_CATEGORY_COLORS[categoryKey] ?? LOREBOOK_CATEGORY_COLORS.uncategorized;

  const rowActions: CatalogRowAction[] = [
    {
      key: "toggle",
      title: isEnabled ? "Switch off" : "Switch on",
      label: `${isEnabled ? "Switch off" : "Switch on"} ${lorebook.name}`,
      icon: <Power size="0.75rem" aria-hidden="true" />,
      className: isEnabled
        ? "text-amber-400 hover:bg-amber-400/10"
        : "text-[var(--muted-foreground)] hover:bg-amber-400/10 hover:text-amber-400",
      onClick: () => onToggleEnabled(lorebook),
    },
    {
      key: "duplicate",
      title: "Copy",
      label: `Copy ${lorebook.name}`,
      icon: <Copy size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-sky-400/10 hover:text-sky-400",
      onClick: () => onDuplicate(lorebook),
    },
    {
      key: "delete",
      title: "Delete",
      label: `Delete ${lorebook.name}`,
      icon: <Trash2 size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--destructive)] hover:bg-[var(--destructive)]/15",
      onClick: () => onDelete(lorebook),
    },
  ];

  const rowActionsProps = catalogRowActionsRowProps(rowActions.length);
  const descriptionText = lorebook.description?.trim() ?? "";
  const tokenBudget =
    typeof lorebook.tokenBudget === "number" && lorebook.tokenBudget > 0 ? lorebook.tokenBudget : null;

  const handleRowActivate = () => {
    if (selectionMode) onToggleSelection(lorebook.id);
    else onOpen(lorebook.id);
  };

  const handleRowKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.currentTarget !== event.target) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (event.repeat) return;
    handleRowActivate();
  };

  const thumbnailVisual = (
    <>
      {thumbnailUrl ? (
        <img
          src={thumbnailUrl}
          alt=""
          className={cn("h-full w-full rounded-xl object-cover", !isEnabled && "grayscale opacity-60")}
        />
      ) : (
        <CategoryIcon size="1rem" aria-hidden="true" />
      )}
      {isEnabled && (
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] ring-2 ring-[var(--sidebar)]"
        />
      )}
    </>
  );

  return (
    <div
      draggable={draggable}
      onDragStart={(event) => onDragStart(event, lorebook.id)}
      onDragEnd={onDragEnd}
      onClick={handleRowActivate}
      style={selectionMode ? undefined : rowActionsProps.style}
      className={cn(
        "group relative flex cursor-pointer items-center gap-3 rounded-xl p-2.5 transition-all hover:bg-[var(--sidebar-accent)] has-[[data-row-action]:focus-visible]:ring-2 has-[[data-row-action]:focus-visible]:ring-[var(--primary)]/50",
        !selectionMode && rowActionsProps.className,
        selectionMode && isSelected && "bg-amber-400/10 ring-1 ring-amber-400/40",
        isDragging && "opacity-55 ring-1 ring-amber-400/35",
      )}
    >
      {selectionMode && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelection(lorebook.id);
          }}
          aria-label={isSelected ? `Deselect ${lorebook.name}` : `Select ${lorebook.name}`}
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
            isSelected
              ? "border-amber-400 bg-amber-400 text-white"
              : "border-[var(--muted-foreground)]/40 bg-[var(--secondary)] text-transparent",
          )}
        >
          <Check size="0.75rem" aria-hidden="true" />
        </button>
      )}

      {selectionMode ? (
        <div
          className={cn(
            "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm",
            gradientClass,
            !isEnabled && !thumbnailUrl && "grayscale opacity-60",
          )}
        >
          {thumbnailVisual}
        </div>
      ) : (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onImageClick(event, lorebook.id);
          }}
          title="Change picture"
          aria-label={`Change picture for ${lorebook.name}`}
          className={cn(
            "group/thumb relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
            gradientClass,
            !isEnabled && !thumbnailUrl && "grayscale opacity-60",
          )}
        >
          {thumbnailVisual}
          <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 opacity-0 transition-opacity group-hover/thumb:opacity-100 group-focus-visible/thumb:opacity-100">
            <Camera size="0.75rem" className="text-white" aria-hidden="true" />
          </span>
        </button>
      )}

      <div
        role="button"
        tabIndex={0}
        data-row-action
        aria-pressed={selectionMode ? isSelected : undefined}
        onKeyDown={handleRowKeyDown}
        className={cn("min-w-0 flex-1 outline-none", !isEnabled && "opacity-65")}
      >
        <div className="truncate text-sm font-medium">
          {lorebook.name}
          <span className="sr-only">{isEnabled ? ", switched on" : ", switched off"}</span>
        </div>
        <div className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
          <span>{typeLabel}</span>
          {tokenBudget !== null && <span>{` · ~${formatLorebookTokenBudget(tokenBudget)} budget`}</span>}
          {linkedName && (
            <span>
              {" · "}
              <UserRound size="0.625rem" className="mr-0.5 inline -translate-y-px align-middle" aria-hidden="true" />
              {linkedName}
            </span>
          )}
          <span>{descriptionText ? ` · ${descriptionText}` : " · No description"}</span>
        </div>
      </div>

      {!selectionMode && <CatalogRowActions actions={rowActions} />}
    </div>
  );
}
