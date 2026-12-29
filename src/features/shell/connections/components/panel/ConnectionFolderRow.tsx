import { useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronRight, GripVertical, Pencil, Trash2 } from "lucide-react";
import type { ConnectionFolder } from "../../../../../engine/contracts/types/connection";
import { cn } from "../../../../../shared/lib/utils";
import type { ConnectionRowData } from "./DefaultConnectionCards";

export interface ConnectionFolderRowProps {
  folder: ConnectionFolder;
  entries: ConnectionRowData[];
  renderConnectionRow: (conn: ConnectionRowData) => ReactNode;
  isDropTarget: boolean;
  isDragging?: boolean;
  folderLandsAt?: "before" | "after" | null;
  draggedConnectionId: string | null;
  onGripPointerDown?: (event: ReactPointerEvent<HTMLElement>, folderId: string) => void;
  onToggleCollapse: (folder: ConnectionFolder) => void;
  onRename: (folderId: string, name: string) => void;
  onDelete: (folder: ConnectionFolder) => void;
  onConnectionDragOver: (event: DragEvent<HTMLElement>, folderId: string) => void;
  onConnectionDragLeave: (event: DragEvent<HTMLElement>, folderId: string) => void;
  onConnectionDrop: (event: DragEvent<HTMLElement>, folderId: string) => void;
}

export function ConnectionFolderRow({
  folder,
  entries,
  renderConnectionRow,
  isDropTarget,
  isDragging = false,
  folderLandsAt = null,
  draggedConnectionId,
  onGripPointerDown,
  onToggleCollapse,
  onRename,
  onDelete,
  onConnectionDragOver,
  onConnectionDragLeave,
  onConnectionDrop,
}: ConnectionFolderRowProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(folder.name);

  const commitRename = () => {
    setRenaming(false);
    onRename(folder.id, renameValue);
  };

  return (
    <div
      data-connection-folder-id={folder.id}
      onDragOver={(event) => onConnectionDragOver(event, folder.id)}
      onDragLeave={(event) => onConnectionDragLeave(event, folder.id)}
      onDrop={(event) => onConnectionDrop(event, folder.id)}
      className={cn(
        "rounded-lg transition-colors",
        isDragging && "opacity-60",
        isDropTarget && "bg-[var(--primary)]/10 ring-1 ring-[var(--primary)]/40",
        draggedConnectionId && !isDropTarget && "border border-dashed border-transparent",
        folderLandsAt === "before" && "shadow-[inset_0_2px_0_var(--primary)]",
        folderLandsAt === "after" && "shadow-[inset_0_-2px_0_var(--primary)]",
      )}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onToggleCollapse(folder)}
        onKeyDown={(event) => {
          if (renaming) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggleCollapse(folder);
          }
        }}
        className="group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--accent)]/60"
      >
        <span
          role="presentation"
          onPointerDown={(event) => onGripPointerDown?.(event, folder.id)}
          onClick={(event) => event.stopPropagation()}
          className="shrink-0 touch-none cursor-grab text-[var(--muted-foreground)] opacity-60 transition-opacity hover:opacity-100"
          title="Drag to reorder folder"
        >
          <GripVertical size="0.875rem" aria-hidden="true" />
        </span>

        <ChevronRight
          size="0.875rem"
          aria-hidden="true"
          className={cn(
            "shrink-0 text-[var(--muted-foreground)] transition-transform",
            !folder.collapsed && "rotate-90",
          )}
        />

        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: folder.color || "#6b7280" }}
        />

        {renaming ? (
          <input
            type="text"
            autoFocus
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                event.preventDefault();
                commitRename();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setRenameValue(folder.name);
                setRenaming(false);
              }
            }}
            className="min-w-0 flex-1 rounded bg-[var(--background)] px-1.5 py-0.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--ring)] focus:outline-none"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate font-medium text-[var(--foreground)]" title={folder.name}>
            {folder.name}
          </span>
        )}

        {entries.length > 0 && (
          <span className="shrink-0 rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
            {entries.length}
          </span>
        )}

        <div
          data-de-koi-action-group="connection-folder"
          className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
        >
          <button
            type="button"
            title="Rename folder"
            aria-label="Rename folder"
            onClick={(event) => {
              event.stopPropagation();
              setRenameValue(folder.name);
              setRenaming(true);
            }}
            className="rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <Pencil size="0.75rem" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Delete folder"
            aria-label="Delete folder"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(folder);
            }}
            className="rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
          >
            <Trash2 size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      {!folder.collapsed && entries.length > 0 && (
        <div className="mt-1 space-y-1 pl-4">
          {entries.map((entry) => (
            <div key={entry.id}>{renderConnectionRow(entry)}</div>
          ))}
        </div>
      )}
    </div>
  );
}
