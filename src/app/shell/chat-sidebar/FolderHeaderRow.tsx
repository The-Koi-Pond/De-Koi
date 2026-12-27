import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { ChevronDown, ChevronRight, Folder, GripVertical, Pencil, Trash2 } from "lucide-react";

import type { ChatFolder } from "../../../engine/contracts/types/chat";
import { cn } from "../../../shared/lib/utils";
import type { ChatSidebarRowMeasure } from "../chat-sidebar-virtual-list";
import { FOLDER_DRAG_MIME } from "./chat-sidebar-helpers";

export interface FolderHeaderRowProps {
  folder: ChatFolder;
  entriesCount: number;
  style: CSSProperties;
  measure?: ChatSidebarRowMeasure;
  isDropTarget: boolean;
  isFolderDropTarget: boolean;
  draggedChatId: string | null;
  draggedFolderId: string | null;
  onToggleCollapse: (folder: ChatFolder) => void;
  onRename: (folderId: string, name: string) => void;
  onDelete: (folderId: string) => void;
  onChatDragOver: (event: DragEvent<HTMLDivElement>, folderId: string) => void;
  onChatDragLeave: (folderId: string) => void;
  onChatDrop: (event: DragEvent<HTMLDivElement>, folderId: string) => void;
  onFolderDragStart: (event: DragEvent<HTMLDivElement>, folderId: string) => void;
  onFolderDragOver: (event: DragEvent<HTMLDivElement>, folderId: string) => void;
  onFolderDrop: (event: DragEvent<HTMLDivElement>, folderId: string) => void;
  onFolderDragEnd: () => void;
}

function isFolderDragEvent(event: DragEvent<HTMLDivElement>, draggedFolderId: string | null): boolean {
  return draggedFolderId !== null || Array.from(event.dataTransfer.types).includes(FOLDER_DRAG_MIME);
}

export function FolderHeaderRow({
  folder,
  entriesCount,
  style,
  measure,
  isDropTarget,
  isFolderDropTarget,
  draggedChatId,
  draggedFolderId,
  onToggleCollapse,
  onRename,
  onDelete,
  onChatDragOver,
  onChatDragLeave,
  onChatDrop,
  onFolderDragStart,
  onFolderDragOver,
  onFolderDrop,
  onFolderDragEnd,
}: FolderHeaderRowProps) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(folder.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commitRename = () => {
    const trimmed = draftName.trim();
    setEditing(false);
    if (trimmed && trimmed !== folder.name) {
      onRename(folder.id, trimmed);
    } else {
      setDraftName(folder.name);
    }
  };

  const cancelRename = () => {
    setDraftName(folder.name);
    setEditing(false);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (isFolderDragEvent(event, draggedFolderId)) {
      onFolderDragOver(event, folder.id);
      return;
    }
    if (draggedChatId !== null || event.dataTransfer.types.length > 0) {
      onChatDragOver(event, folder.id);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (isFolderDragEvent(event, draggedFolderId)) {
      onFolderDrop(event, folder.id);
      return;
    }
    onChatDrop(event, folder.id);
  };

  const isBeingDragged = draggedFolderId === folder.id;

  return (
    <div
      {...measure}
      style={style}
      draggable={!editing}
      onDragStart={(event) => {
        if (editing) return;
        onFolderDragStart(event, folder.id);
      }}
      onDragOver={handleDragOver}
      onDragLeave={() => onChatDragLeave(folder.id)}
      onDrop={handleDrop}
      onDragEnd={onFolderDragEnd}
      className={cn(
        "group flex items-center gap-1 rounded-lg px-1.5 py-1 transition-colors",
        isDropTarget && "bg-[var(--primary)]/15 ring-1 ring-[var(--primary)]/50",
        isFolderDropTarget && "border-t-2 border-[var(--primary)]",
        isBeingDragged && "opacity-50",
      )}
    >
      <span
        aria-hidden="true"
        className="cursor-grab shrink-0 text-[var(--muted-foreground)]/60 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
        title="Drag to reorder folder"
      >
        <GripVertical size="0.75rem" />
      </span>

      {editing ? (
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Folder
            size="0.8125rem"
            className="shrink-0 text-[var(--muted-foreground)]"
            style={folder.color ? { color: folder.color } : undefined}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitRename();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelRename();
              }
            }}
            aria-label={`Rename folder ${folder.name}`}
            className="min-w-0 flex-1 rounded border border-[var(--primary)]/50 bg-[var(--secondary)] px-1.5 py-0.5 text-xs text-[var(--foreground)] outline-none"
          />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-expanded={!folder.collapsed}
          aria-label={`${folder.collapsed ? "Expand" : "Collapse"} folder ${folder.name}`}
          onClick={() => onToggleCollapse(folder)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onToggleCollapse(folder);
            }
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          {folder.collapsed ? (
            <ChevronRight size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          ) : (
            <ChevronDown size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          )}
          <Folder
            size="0.8125rem"
            className="shrink-0 text-[var(--muted-foreground)]"
            style={folder.color ? { color: folder.color } : undefined}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--foreground)]">{folder.name}</span>
          {entriesCount > 0 && (
            <span className="shrink-0 rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
              {entriesCount}
            </span>
          )}
        </div>
      )}

      {!editing && (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setDraftName(folder.name);
              setEditing(true);
            }}
            aria-label={`Rename folder ${folder.name}`}
            title="Rename folder"
            className="rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <Pencil size="0.6875rem" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(folder.id);
            }}
            aria-label={`Delete folder ${folder.name}`}
            title="Delete folder"
            className="rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <Trash2 size="0.6875rem" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
