import type { DragEvent } from "react";
import { Camera, Check, Copy, Star, Trash2, User } from "lucide-react";

import { cn } from "../../../../../shared/lib/utils";
import {
  CatalogRowActions,
  catalogRowActionsRowProps,
  type CatalogRowAction,
} from "../../../components/CatalogPanelControls";
import { personaAvatarUrl } from "../../lib/persona-avatar-url";
import { parsePersonaTags, type PersonaPanelRow } from "../../lib/personas-panel-model";
import { PersonaAvatarImage } from "../PersonaAvatarImage";

interface PersonaListItemProps {
  persona: PersonaPanelRow;
  isActive: boolean;
  selectionMode: boolean;
  isSelected: boolean;
  isAssigning: boolean;
  isInTargetGroup: boolean;
  draggable: boolean;
  isDragging: boolean;
  onToggleSelection: (personaId: string) => void;
  onToggleAssign: (personaId: string) => void;
  onOpenDetail: (personaId: string) => void;
  onUploadAvatar: (personaId: string) => void;
  onActivate: (persona: PersonaPanelRow) => void;
  onDuplicate: (persona: PersonaPanelRow) => void;
  onDelete: (persona: PersonaPanelRow) => void;
  onCycleTag: (tag: string) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, personaId: string) => void;
  onDragEnd: () => void;
}

export function PersonaListItem({
  persona,
  isActive,
  selectionMode,
  isSelected,
  isAssigning,
  isInTargetGroup,
  draggable,
  isDragging,
  onToggleSelection,
  onToggleAssign,
  onOpenDetail,
  onUploadAvatar,
  onActivate,
  onDuplicate,
  onDelete,
  onCycleTag,
  onDragStart,
  onDragEnd,
}: PersonaListItemProps) {
  const personaName = persona.name.trim() || "Unnamed";
  const avatarUrl = personaAvatarUrl(persona);
  const tags = parsePersonaTags(persona);
  const subtitle = (persona.comment ?? "").trim() || (persona.description ?? "").trim();
  const showActions = !selectionMode && !isAssigning;

  const rowActions: CatalogRowAction[] = [
    ...(!isActive
      ? [
          {
            key: "activate",
            title: "Set as active",
            label: `Set ${personaName} as active`,
            icon: <Star size="0.75rem" aria-hidden="true" />,
            className: "text-[var(--muted-foreground)] hover:bg-emerald-500/12 hover:text-emerald-400",
            onClick: () => onActivate(persona),
          },
        ]
      : []),
    {
      key: "duplicate",
      title: "Duplicate",
      label: `Duplicate ${personaName}`,
      icon: <Copy size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-sky-400/10 hover:text-sky-400",
      onClick: () => onDuplicate(persona),
    },
    {
      key: "delete",
      title: "Delete",
      label: `Delete ${personaName}`,
      icon: <Trash2 size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--destructive)] hover:bg-[var(--destructive)]/15",
      onClick: () => onDelete(persona),
    },
  ];
  const rowActionsProps = catalogRowActionsRowProps(rowActions.length);

  const rowActionLabel = selectionMode
    ? `${isSelected ? "Deselect" : "Select"} ${personaName}`
    : isAssigning
      ? `${isInTargetGroup ? "Remove" : "Move"} ${personaName} ${isInTargetGroup ? "from" : "to"} folder`
      : `Open ${personaName}${isActive ? " (active)" : ""}`;

  const activateRow = () => {
    if (selectionMode) {
      onToggleSelection(persona.id);
    } else if (isAssigning) {
      onToggleAssign(persona.id);
    } else {
      onOpenDetail(persona.id);
    }
  };

  const avatarContent = (
    <>
      {avatarUrl ? (
        <div className="absolute inset-0 overflow-hidden rounded-xl">
          <PersonaAvatarImage persona={persona} alt={personaName} className="h-full w-full" thumbnailSize={128} />
        </div>
      ) : (
        <User size="1rem" aria-hidden="true" />
      )}
      {isActive && !isAssigning && (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-1 ring-[var(--background)]"
        >
          <Star size="0.5625rem" className="fill-current" />
        </span>
      )}
      {isAssigning && isInTargetGroup && (
        <span
          aria-hidden="true"
          className="absolute -left-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm"
        >
          <Check size="0.5625rem" />
        </span>
      )}
    </>
  );

  return (
    <div
      draggable={draggable}
      onClick={activateRow}
      onDragStart={(event) => onDragStart(event, persona.id)}
      onDragEnd={onDragEnd}
      style={showActions ? rowActionsProps.style : undefined}
      className={cn(
        "group relative flex cursor-pointer items-center gap-2.5 rounded-xl p-2 transition-all hover:bg-[var(--sidebar-accent)]",
        showActions && rowActionsProps.className,
        "has-[[data-row-action]:focus-visible]:ring-2 has-[[data-row-action]:focus-visible]:ring-emerald-400/50",
        selectionMode && isSelected && "bg-emerald-400/10 ring-1 ring-emerald-400/45",
        isActive && !isAssigning && !selectionMode && "bg-emerald-400/8 ring-1 ring-emerald-400/45",
        isAssigning && isInTargetGroup && "bg-emerald-500/10 ring-1 ring-emerald-400/50",
        isAssigning && !isInTargetGroup && "opacity-60 hover:opacity-100",
        isDragging && "opacity-55 ring-1 ring-emerald-400/35",
      )}
    >
      {selectionMode && (
        <button
          type="button"
          aria-label={isSelected ? `Deselect ${personaName}` : `Select ${personaName}`}
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors",
            isSelected
              ? "border-emerald-400 bg-emerald-500 text-white"
              : "border-[var(--muted-foreground)]/40 bg-[var(--secondary)] text-transparent",
          )}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelection(persona.id);
          }}
        >
          <Check size="0.75rem" aria-hidden="true" />
        </button>
      )}

      {showActions ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onUploadAvatar(persona.id);
          }}
          aria-label={`Change avatar for ${personaName}`}
          title={`Change avatar for ${personaName}`}
          className={cn(
            "group/avatar relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
            isActive && "ring-2 ring-emerald-400/70",
          )}
        >
          {avatarContent}
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50 opacity-0 transition-opacity group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100"
          >
            <Camera size="0.875rem" className="text-white" />
          </span>
        </button>
      ) : (
        <div
          className={cn(
            "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-sm",
            isActive && !isAssigning && "ring-2 ring-emerald-400/70",
          )}
        >
          {avatarContent}
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        data-row-action
        aria-label={rowActionLabel}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (event.repeat) return;
          activateRow();
        }}
        className="min-w-0 flex-1 outline-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium">{personaName}</span>
          {isActive && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-px text-[0.5625rem] font-semibold text-emerald-400 ring-1 ring-emerald-400/30">
              Active
            </span>
          )}
        </div>

        {(isAssigning || subtitle) && (
          <div className="truncate text-[0.625rem] text-[var(--muted-foreground)]">
            {isAssigning ? (isInTargetGroup ? "In folder - click to remove" : "Click to move to folder") : subtitle}
          </div>
        )}

        {!isAssigning && tags.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-0.5">
            {tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                onClick={(event) => {
                  event.stopPropagation();
                  onCycleTag(tag);
                }}
                className="cursor-pointer rounded-full bg-emerald-400/10 px-1.5 py-px text-[0.5625rem] font-medium text-emerald-400/80 transition-all hover:bg-emerald-400/20 hover:text-emerald-400"
              >
                {tag}
              </span>
            ))}
            {tags.length > 3 && (
              <span className="rounded-full bg-[var(--secondary)] px-1.5 py-px text-[0.5625rem] text-[var(--muted-foreground)]">
                +{tags.length - 3}
              </span>
            )}
          </div>
        )}
      </div>

      {showActions && <CatalogRowActions actions={rowActions} />}
    </div>
  );
}
