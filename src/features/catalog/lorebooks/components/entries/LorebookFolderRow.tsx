import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { ChevronRight, Folder, FolderOpen, GripVertical, ToggleLeft, ToggleRight, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { LorebookFolder } from "../../../../../engine/contracts/types/lorebook";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useDeleteLorebookFolder, useUpdateLorebookFolder } from "../../hooks/use-lorebooks";
import { canReparentFolder } from "../../lib/lorebook-folder-tree";
import { CompactSelect } from "./LorebookEntryRowControls";

export function LorebookFolderRow({
  folder,
  folders,
  lorebookId,
  entryCount,
  isCollapsed,
  onToggleCollapse,
  draggable,
  isDragging,
  isNestTarget = false,
  inheritedDisabled = false,
  onDragHandleMouseDown,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  folder: LorebookFolder;
  folders: LorebookFolder[];
  lorebookId: string;
  entryCount: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  draggable: boolean;
  isDragging: boolean;
  isNestTarget?: boolean;
  inheritedDisabled?: boolean;
  onDragHandleMouseDown: () => void;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragOver: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDrop: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}) {
  const updateFolder = useUpdateLorebookFolder();
  const deleteFolder = useDeleteLorebookFolder();

  const [localEnabled, setLocalEnabled] = useState(folder.enabled !== false);
  const [localName, setLocalName] = useState(folder.name);
  const [localParentId, setLocalParentId] = useState<string | null>(folder.parentFolderId ?? null);

  const editingNameRef = useRef(false);
  const cancelNameBlurRef = useRef(false);

  useEffect(() => {
    setLocalEnabled(folder.enabled !== false);
  }, [folder.enabled]);

  useEffect(() => {
    if (!editingNameRef.current) {
      setLocalName(folder.name);
    }
  }, [folder.name]);

  useEffect(() => {
    setLocalParentId(folder.parentFolderId ?? null);
  }, [folder.parentFolderId]);

  const parentOptions = useMemo(() => {
    const candidates = folders
      .filter((candidate) => canReparentFolder(folders, folder.id, candidate.id).ok)
      .map((candidate) => ({ value: candidate.id, label: candidate.name }));
    return [{ value: "", label: "(no parent)" }, ...candidates];
  }, [folders, folder.id]);

  const showParentSelect = folders.length > 1 || localParentId !== null;
  const effectivelyDisabled = !localEnabled || inheritedDisabled;

  const handleToggleEnabled = () => {
    const prev = localEnabled;
    const next = !prev;
    setLocalEnabled(next);
    updateFolder.mutate(
      { lorebookId, folderId: folder.id, enabled: next },
      {
        onError: (error) => {
          setLocalEnabled(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update folder. Try again." }));
        },
      },
    );
  };

  const handleCommitName = () => {
    editingNameRef.current = false;
    if (cancelNameBlurRef.current) {
      cancelNameBlurRef.current = false;
      setLocalName(folder.name);
      return;
    }
    const trimmed = localName.trim();
    if (!trimmed) {
      setLocalName(folder.name);
      return;
    }
    if (trimmed === folder.name) {
      if (localName !== trimmed) setLocalName(trimmed);
      return;
    }
    const prev = folder.name;
    setLocalName(trimmed);
    updateFolder.mutate(
      { lorebookId, folderId: folder.id, name: trimmed },
      {
        onError: (error) => {
          setLocalName(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't rename folder. Try again." }));
        },
      },
    );
  };

  const handleParentChange = (value: string) => {
    const nextParentId = value === "" ? null : value;
    if (nextParentId === localParentId) return;
    const check = canReparentFolder(folders, folder.id, nextParentId);
    if (!check.ok) {
      toast.error(check.reason);
      return;
    }
    const prev = localParentId;
    setLocalParentId(nextParentId);
    updateFolder.mutate(
      { lorebookId, folderId: folder.id, parentFolderId: nextParentId },
      {
        onError: (error) => {
          setLocalParentId(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't move folder. Try again." }));
        },
      },
    );
  };

  const handleDelete = async () => {
    const childCount = folders.filter((candidate) => candidate.parentFolderId === folder.id).length;
    const details: string[] = [];
    if (entryCount > 0) {
      details.push(
        `${entryCount} ${entryCount === 1 ? "entry" : "entries"} in this folder will move back to the root level.`,
      );
    }
    if (childCount > 0) {
      details.push(`${childCount} ${childCount === 1 ? "subfolder" : "subfolders"} will move to the top level.`);
    }
    const message =
      details.length > 0 ? `Delete folder "${folder.name}"? ${details.join(" ")}` : `Delete folder "${folder.name}"?`;

    const confirmed = await showConfirmDialog({
      title: "Delete Folder",
      message,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deleteFolder.mutateAsync({ lorebookId, folderId: folder.id });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete folder. Try again." }));
    }
  };

  const toggleTitle = inheritedDisabled
    ? "A parent folder is disabled, so this folder stays inactive even when enabled."
    : localEnabled
      ? "Disable folder"
      : "Enable folder";

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        "group flex min-w-0 flex-wrap items-center gap-1.5 rounded-xl border px-2.5 py-2 transition-all sm:flex-nowrap",
        isNestTarget
          ? "border-amber-400 bg-amber-400/10 ring-1 ring-amber-400/40"
          : effectivelyDisabled
            ? "border-[var(--border)] bg-[var(--secondary)]/35 opacity-75"
            : "border-[var(--border)] bg-[var(--secondary)]/65 hover:border-[var(--border)]/90",
        isDragging && "opacity-40",
      )}
    >
      <span
        onMouseDown={onDragHandleMouseDown}
        className={cn(
          "flex h-6 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)]",
          draggable ? "cursor-grab active:cursor-grabbing hover:text-[var(--foreground)]" : "cursor-default opacity-30",
        )}
        title={draggable ? "Drag to reorder or nest folder" : undefined}
        aria-hidden="true"
      >
        <GripVertical size="0.8125rem" />
      </span>

      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={isCollapsed ? `Expand folder ${folder.name}` : `Collapse folder ${folder.name}`}
        aria-expanded={!isCollapsed}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
      >
        <ChevronRight size="0.875rem" className={cn("transition-transform", !isCollapsed && "rotate-90")} />
      </button>

      <button
        type="button"
        onClick={handleToggleEnabled}
        aria-label={localEnabled ? `Disable folder ${folder.name}` : `Enable folder ${folder.name}`}
        aria-pressed={localEnabled}
        title={toggleTitle}
        className="flex h-6 shrink-0 items-center justify-center rounded-md px-0.5 transition-colors hover:bg-[var(--accent)]/60"
      >
        {localEnabled ? (
          <ToggleRight
            size="1.25rem"
            className={inheritedDisabled ? "text-[var(--muted-foreground)] opacity-60" : "text-amber-400"}
          />
        ) : (
          <ToggleLeft size="1.25rem" className="text-[var(--muted-foreground)]" />
        )}
      </button>

      {isCollapsed ? (
        <Folder
          size="0.875rem"
          className={cn("shrink-0", effectivelyDisabled ? "text-[var(--muted-foreground)]" : "text-amber-400")}
        />
      ) : (
        <FolderOpen
          size="0.875rem"
          className={cn("shrink-0", effectivelyDisabled ? "text-[var(--muted-foreground)]" : "text-amber-400")}
        />
      )}

      <input
        type="text"
        value={localName}
        aria-label="Folder name"
        onFocus={() => {
          editingNameRef.current = true;
        }}
        onChange={(event) => setLocalName(event.target.value)}
        onBlur={handleCommitName}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelNameBlurRef.current = true;
            setLocalName(folder.name);
            event.currentTarget.blur();
          }
        }}
        className={cn(
          "min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--background)]/50 focus:bg-[var(--background)] focus:outline-none focus:ring-1 focus:ring-amber-400/70",
          effectivelyDisabled && "text-[var(--muted-foreground)]",
        )}
      />

      {inheritedDisabled && (
        <span
          className="shrink-0 rounded-full bg-[var(--muted)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]"
          title="Disabled because a parent folder is turned off"
        >
          parent off
        </span>
      )}

      {showParentSelect && (
        <CompactSelect
          value={localParentId ?? ""}
          onChange={handleParentChange}
          options={parentOptions}
          title="Parent folder"
          className="max-w-[7.5rem] sm:max-w-[9.5rem]"
        />
      )}

      <span
        className="shrink-0 rounded-full bg-[var(--background)]/80 px-2 py-0.5 text-[0.625rem] tabular-nums text-[var(--muted-foreground)] ring-1 ring-[var(--border)]"
        title={`${entryCount} ${entryCount === 1 ? "entry" : "entries"}`}
      >
        {entryCount}
      </span>

      <button
        type="button"
        onClick={() => void handleDelete()}
        disabled={deleteFolder.isPending}
        aria-label={`Delete folder ${folder.name}`}
        title="Delete folder"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] opacity-0 transition-all hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 disabled:opacity-40 max-md:opacity-100"
      >
        <Trash2 size="0.75rem" />
      </button>
    </div>
  );
}
