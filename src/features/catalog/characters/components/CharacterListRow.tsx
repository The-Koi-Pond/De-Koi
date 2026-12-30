import type { CSSProperties, DragEvent } from "react";
import { Check, Copy, MessageCircle, Star, Trash2, User } from "lucide-react";

import { getCharacterTitle } from "../../../../shared/lib/character-display";
import { cn } from "../../../../shared/lib/utils";
import {
  CatalogRowActions,
  catalogRowActionsRowProps,
  type CatalogRowAction,
} from "../../components/CatalogPanelControls";
import { characterAvatarUrl } from "../lib/character-avatar-url";
import { getText } from "../lib/character-library-model";
import { getCharacterPreviewMetadata, getCharacterTags, type ParsedCharacterRow } from "../lib/characters-panel-model";
import { CharacterAvatarImage } from "./CharacterAvatarImage";

export type CharacterListRowContextMenuRequest = {
  x: number;
  y: number;
  charId: string;
  charName: string;
};

export type CharacterListRowAssigningGroup = {
  id: string;
  memberIds: string[];
};

interface CharacterListRowProps {
  character: ParsedCharacterRow;
  hasActiveChat: boolean;
  isSelected: boolean;
  isBulkSelected: boolean;
  selectionMode: boolean;
  isAssigning: boolean;
  assigningGroup: CharacterListRowAssigningGroup | null;
  draggable: boolean;
  isDragging: boolean;
  onToggleSelection: (characterId: string) => void;
  onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void;
  onOpenCharacterDetail: (characterId: string) => void;
  onOpenContextMenu: (request: CharacterListRowContextMenuRequest) => void;
  onToggleChatCharacter: (characterId: string) => void;
  onDuplicateCharacter: (character: ParsedCharacterRow) => void;
  onDeleteCharacter: (character: ParsedCharacterRow) => void;
  onToggleIncludedTag: (tag: string) => void;
  onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string) => void;
  onCharacterDragEnd: () => void;
}

function getNameColorStyle(color: string): CSSProperties | undefined {
  if (!color) return undefined;
  if (/^linear-gradient\(/i.test(color)) {
    return {
      backgroundImage: color,
      WebkitBackgroundClip: "text",
      backgroundClip: "text",
      color: "transparent",
    };
  }
  return { color };
}

export function CharacterListRow({
  character,
  hasActiveChat,
  isSelected,
  isBulkSelected,
  selectionMode,
  isAssigning,
  assigningGroup,
  draggable,
  isDragging,
  onToggleSelection,
  onToggleGroupMember,
  onOpenCharacterDetail,
  onOpenContextMenu,
  onToggleChatCharacter,
  onDuplicateCharacter,
  onDeleteCharacter,
  onToggleIncludedTag,
  onCharacterDragStart,
  onCharacterDragEnd,
}: CharacterListRowProps) {
  const charName = getText(character.parsed.name) || "Unnamed";
  const charTitle = getCharacterTitle({ name: charName, comment: character.comment });
  const charTags = getCharacterTags(character);
  const extensions =
    character.parsed.extensions &&
    typeof character.parsed.extensions === "object" &&
    !Array.isArray(character.parsed.extensions)
      ? character.parsed.extensions
      : {};
  const charNameColor = typeof extensions.nameColor === "string" ? extensions.nameColor.trim() : "";
  const isFavorite = Boolean(extensions.fav);
  const avatarCrop = extensions.avatarCrop;
  const avatarUrl = characterAvatarUrl(character);
  const previewMetadata = getCharacterPreviewMetadata(character);

  const isInAssigningGroup = assigningGroup ? assigningGroup.memberIds.includes(character.id) : false;
  const showActions = !isAssigning && !selectionMode;

  const activateRow = () => {
    if (selectionMode) {
      onToggleSelection(character.id);
    } else if (assigningGroup) {
      onToggleGroupMember(assigningGroup.id, character.id, assigningGroup.memberIds);
    } else {
      onOpenCharacterDetail(character.id);
    }
  };

  const rowActions: CatalogRowAction[] = [
    {
      key: "start",
      title: "Start a chat",
      label: `Start a chat with ${charName}`,
      hasPopup: "menu",
      icon: <MessageCircle size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-[var(--primary)]/12 hover:text-[var(--primary)]",
      onClick: (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        onOpenContextMenu({
          x: rect.left,
          y: rect.bottom,
          charId: character.id,
          charName,
        });
      },
    },
    ...(hasActiveChat
      ? [
          {
            key: "chat",
            title: isSelected ? "Remove from chat" : "Add to chat",
            label: isSelected ? `Remove ${charName} from chat` : `Add ${charName} to chat`,
            icon: <Check size="0.75rem" aria-hidden="true" />,
            className: isSelected
              ? "bg-[var(--primary)]/12 text-[var(--primary)] hover:bg-[var(--primary)]/20"
              : "text-[var(--muted-foreground)] hover:bg-[var(--primary)]/12 hover:text-[var(--primary)]",
            onClick: () => onToggleChatCharacter(character.id),
          },
        ]
      : []),
    {
      key: "duplicate",
      title: "Duplicate",
      label: `Duplicate ${charName}`,
      icon: <Copy size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-sky-400/10 hover:text-sky-400",
      onClick: () => onDuplicateCharacter(character),
    },
    {
      key: "delete",
      title: "Delete",
      label: `Delete ${charName}`,
      icon: <Trash2 size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--destructive)] hover:bg-[var(--destructive)]/15",
      onClick: () => onDeleteCharacter(character),
    },
  ];

  const rowActionsProps = catalogRowActionsRowProps(rowActions.length);
  const nameStyle = getNameColorStyle(charNameColor);

  const rowActionLabel = selectionMode
    ? `${isBulkSelected ? "Deselect" : "Select"} ${charName}`
    : isAssigning
      ? `${isInAssigningGroup ? "Remove" : "Move"} ${charName} ${isInAssigningGroup ? "from" : "to"} folder`
      : `Open ${charName}${isSelected ? " (in chat)" : ""}`;

  return (
    <div
      draggable={draggable}
      onClick={activateRow}
      onContextMenu={(event) => {
        if (selectionMode || isAssigning) return;
        event.preventDefault();
        onOpenContextMenu({
          x: event.clientX,
          y: event.clientY,
          charId: character.id,
          charName,
        });
      }}
      onDragStart={(event) => onCharacterDragStart(event, character.id)}
      onDragEnd={onCharacterDragEnd}
      style={showActions ? rowActionsProps.style : undefined}
      className={cn(
        "group relative flex cursor-pointer items-center gap-2.5 rounded-xl p-2 transition-all hover:bg-[var(--sidebar-accent)]",
        showActions && rowActionsProps.className,
        "has-[[data-row-action]:focus-visible]:ring-2 has-[[data-row-action]:focus-visible]:ring-[var(--ring)]",
        selectionMode && isBulkSelected && "bg-[var(--primary)]/10 ring-1 ring-[var(--primary)]/45",
        isSelected && !isAssigning && !selectionMode && "bg-[var(--primary)]/8 ring-1 ring-[var(--primary)]/45",
        isAssigning && isInAssigningGroup && "bg-violet-500/10 ring-1 ring-violet-400/50",
        isAssigning && !isInAssigningGroup && "opacity-60 hover:opacity-100",
        isDragging && "opacity-55 ring-1 ring-[var(--primary)]/35",
      )}
    >
      {selectionMode && (
        <button
          type="button"
          aria-label={isBulkSelected ? "Deselect character" : "Select character"}
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors",
            isBulkSelected
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--muted-foreground)]/40 bg-[var(--secondary)] text-transparent",
          )}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelection(character.id);
          }}
        >
          <Check size="0.75rem" aria-hidden="true" />
        </button>
      )}

      <div
        className={cn(
          "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--secondary)] text-[var(--muted-foreground)] shadow-sm",
          isSelected && !isAssigning && !selectionMode && "ring-2 ring-[var(--primary)]/70",
        )}
      >
        {avatarUrl ? (
          <div className="absolute inset-0 overflow-hidden rounded-xl">
            <CharacterAvatarImage
              src={avatarUrl}
              avatarFilePath={character.avatarFilePath}
              avatarFilename={character.avatarFilename}
              alt={charName}
              crop={avatarCrop}
              thumbnailSize={128}
              className="h-full w-full"
            />
          </div>
        ) : (
          <User size="1rem" aria-hidden="true" />
        )}

        {isFavorite && !isAssigning && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm ring-1 ring-[var(--background)]"
          >
            <Star size="0.5625rem" className="fill-current" />
          </span>
        )}

        {isSelected && !isAssigning && !selectionMode && (
          <span
            aria-hidden="true"
            className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm ring-1 ring-[var(--background)]"
          >
            <Check size="0.5625rem" />
          </span>
        )}

        {isAssigning && isInAssigningGroup && (
          <span
            aria-hidden="true"
            className="absolute -left-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-violet-500 text-white shadow-sm"
          >
            <Check size="0.5625rem" />
          </span>
        )}
      </div>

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
        <div className="truncate text-sm font-medium" style={nameStyle}>
          {charName}
        </div>

        {charTitle && <div className="truncate text-[0.625rem] italic text-[var(--muted-foreground)]">{charTitle}</div>}

        {(isAssigning || previewMetadata) && (
          <div className="truncate text-[0.625rem] text-[var(--muted-foreground)]">
            {isAssigning
              ? isInAssigningGroup
                ? "In folder - click to remove"
                : "Click to move to folder"
              : previewMetadata}
          </div>
        )}

        {!isAssigning && charTags.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-0.5">
            {charTags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleIncludedTag(tag);
                }}
                className="cursor-pointer rounded-full bg-[var(--primary)]/10 px-1.5 py-px text-[0.5625rem] font-medium text-[var(--primary)]/85 transition-all hover:bg-[var(--primary)]/20 hover:text-[var(--primary)]"
              >
                {tag}
              </span>
            ))}
            {charTags.length > 3 && (
              <span className="rounded-full bg-[var(--secondary)] px-1.5 py-px text-[0.5625rem] text-[var(--muted-foreground)]">
                +{charTags.length - 3}
              </span>
            )}
          </div>
        )}
      </div>

      {showActions && <CatalogRowActions actions={rowActions} />}
    </div>
  );
}
