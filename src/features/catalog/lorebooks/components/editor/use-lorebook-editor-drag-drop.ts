import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import type { LorebookEntry, LorebookFolder } from "../../../../../engine/contracts/types/lorebook";
import { canReparentFolder } from "../../lib/lorebook-folder-tree";

export type FolderDropTarget = {
  id: string;
  zone: "before" | "inside" | "after";
};

export type EntryDropTarget = {
  id: string;
  position: "before" | "after";
};

interface UseLorebookEditorDragDropParams {
  lorebookId: string | null;
  entries: LorebookEntry[];
  folders: LorebookFolder[];
  showFolderGrouping: boolean;
  reorderEntriesPending: boolean;
  reorderFoldersPending: boolean;
  onReorderEntries: (vars: { lorebookId: string; entryIds: string[]; folderId: string | null }) => void;
  onReorderFolders: (vars: { lorebookId: string; folderIds: string[]; parentFolderId: string | null }) => void;
}

function getContainerEntryIds(entries: LorebookEntry[], folderId: string | null): string[] {
  return entries
    .filter((entry) => (entry.folderId ?? null) === folderId)
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.id);
}

function getSiblingFolderIds(folders: LorebookFolder[], parentFolderId: string | null): string[] {
  return folders
    .filter((folder) => (folder.parentFolderId ?? null) === parentFolderId)
    .sort((a, b) => a.order - b.order)
    .map((folder) => folder.id);
}

function insertRelativeToTarget(
  orderedIds: string[],
  draggedId: string,
  targetId: string,
  position: "before" | "after",
): string[] {
  const withoutDragged = orderedIds.filter((id) => id !== draggedId);
  const targetIndex = withoutDragged.indexOf(targetId);
  if (targetIndex === -1) {
    return [...withoutDragged, draggedId];
  }
  const insertIndex = position === "before" ? targetIndex : targetIndex + 1;
  return [...withoutDragged.slice(0, insertIndex), draggedId, ...withoutDragged.slice(insertIndex)];
}

function computeFolderZone(event: ReactDragEvent<HTMLDivElement>): FolderDropTarget["zone"] {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.height <= 0) return "inside";
  const ratio = (event.clientY - rect.top) / rect.height;
  if (ratio < 0.28) return "before";
  if (ratio > 0.72) return "after";
  return "inside";
}

export function useLorebookEditorDragDrop({
  lorebookId,
  entries,
  folders,
  showFolderGrouping,
  reorderEntriesPending,
  reorderFoldersPending,
  onReorderEntries,
  onReorderFolders,
}: UseLorebookEditorDragDropParams) {
  const [draggedEntryId, setDraggedEntryId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<EntryDropTarget | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | null>(null);
  const [dropRoot, setDropRoot] = useState(false);

  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [folderDropTarget, setFolderDropTarget] = useState<FolderDropTarget | null>(null);
  const [folderDropRoot, setFolderDropRoot] = useState(false);

  const entryDragReadyRef = useRef(false);
  const folderDragReadyRef = useRef(false);
  const entryListRef = useRef<HTMLDivElement>(null);

  const canReorderEntries = showFolderGrouping && entries.length > 1 && !reorderEntriesPending;
  const canReorderFolders = showFolderGrouping && folders.length > 1 && !reorderFoldersPending;

  const resetEntryDrag = useCallback(() => {
    entryDragReadyRef.current = false;
    setDraggedEntryId(null);
    setDropTarget(null);
    setDropFolderId(null);
    setDropRoot(false);
  }, []);

  const resetFolderDrag = useCallback(() => {
    folderDragReadyRef.current = false;
    setDraggedFolderId(null);
    setFolderDropTarget(null);
    setFolderDropRoot(false);
  }, []);

  useEffect(() => {
    const clearReady = () => {
      entryDragReadyRef.current = false;
      folderDragReadyRef.current = false;
    };
    window.addEventListener("mouseup", clearReady);
    return () => window.removeEventListener("mouseup", clearReady);
  }, []);

  const handleEntryDragHandleMouseDown = useCallback(() => {
    entryDragReadyRef.current = true;
  }, []);

  const handleEntryDragStart = useCallback(
    (entryId: string, event: ReactDragEvent<HTMLDivElement>) => {
      if (!canReorderEntries || !entryDragReadyRef.current) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", entryId);
      setDraggedEntryId(entryId);
    },
    [canReorderEntries],
  );

  const handleEntryDragOver = useCallback(
    (targetEntryId: string, event: ReactDragEvent<HTMLDivElement>) => {
      if (!draggedEntryId || draggedEntryId === targetEntryId) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const position: EntryDropTarget["position"] = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      setDropTarget((prev) =>
        prev?.id === targetEntryId && prev.position === position ? prev : { id: targetEntryId, position },
      );
      setDropFolderId(null);
      setDropRoot(false);
    },
    [draggedEntryId],
  );

  const handleEntryDrop = useCallback(
    (targetEntryId: string, targetFolderId: string | null, event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (!lorebookId || !draggedEntryId || draggedEntryId === targetEntryId) {
        resetEntryDrag();
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const position: EntryDropTarget["position"] =
        dropTarget?.id === targetEntryId
          ? dropTarget.position
          : event.clientY < rect.top + rect.height / 2
            ? "before"
            : "after";
      const containerIds = getContainerEntryIds(entries, targetFolderId);
      const nextIds = insertRelativeToTarget(containerIds, draggedEntryId, targetEntryId, position);
      onReorderEntries({ lorebookId, entryIds: nextIds, folderId: targetFolderId });
      resetEntryDrag();
    },
    [draggedEntryId, dropTarget, entries, lorebookId, onReorderEntries, resetEntryDrag],
  );

  const handleEntryDragEnd = useCallback(() => {
    resetEntryDrag();
  }, [resetEntryDrag]);

  const handleFolderDragHandleMouseDown = useCallback(() => {
    folderDragReadyRef.current = true;
  }, []);

  const handleFolderDragStart = useCallback(
    (folderId: string, event: ReactDragEvent<HTMLDivElement>) => {
      if (!canReorderFolders || !folderDragReadyRef.current) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", folderId);
      setDraggedFolderId(folderId);
    },
    [canReorderFolders],
  );

  const handleFolderHeaderDragOver = useCallback(
    (targetFolderId: string, event: ReactDragEvent<HTMLDivElement>) => {
      if (draggedEntryId) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDropFolderId(targetFolderId);
        setDropTarget(null);
        setDropRoot(false);
        return;
      }
      if (!draggedFolderId || draggedFolderId === targetFolderId) return;
      event.stopPropagation();
      const targetFolder = folders.find((folder) => folder.id === targetFolderId);
      if (!targetFolder) return;

      const zone = computeFolderZone(event);
      const newParentId = zone === "inside" ? targetFolderId : (targetFolder.parentFolderId ?? null);
      if (!canReparentFolder(folders, draggedFolderId, newParentId).ok) {
        setFolderDropTarget(null);
        return;
      }

      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setFolderDropTarget((prev) =>
        prev?.id === targetFolderId && prev.zone === zone ? prev : { id: targetFolderId, zone },
      );
      setFolderDropRoot(false);
    },
    [draggedEntryId, draggedFolderId, folders],
  );

  const handleFolderHeaderDrop = useCallback(
    (targetFolderId: string, event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();

      if (draggedEntryId && lorebookId) {
        const currentIds = getContainerEntryIds(entries, targetFolderId).filter((id) => id !== draggedEntryId);
        onReorderEntries({
          lorebookId,
          entryIds: [...currentIds, draggedEntryId],
          folderId: targetFolderId,
        });
        resetEntryDrag();
        return;
      }

      if (!draggedFolderId || draggedFolderId === targetFolderId || !lorebookId) {
        resetFolderDrag();
        return;
      }

      const targetFolder = folders.find((folder) => folder.id === targetFolderId);
      if (!targetFolder) {
        resetFolderDrag();
        return;
      }

      const zone = folderDropTarget?.id === targetFolderId ? folderDropTarget.zone : computeFolderZone(event);
      const newParentId = zone === "inside" ? targetFolderId : (targetFolder.parentFolderId ?? null);
      if (!canReparentFolder(folders, draggedFolderId, newParentId).ok) {
        resetFolderDrag();
        return;
      }

      const siblingIds = getSiblingFolderIds(folders, newParentId);
      const nextIds =
        zone === "inside"
          ? [...siblingIds.filter((id) => id !== draggedFolderId), draggedFolderId]
          : insertRelativeToTarget(siblingIds, draggedFolderId, targetFolderId, zone);
      onReorderFolders({ lorebookId, folderIds: nextIds, parentFolderId: newParentId });
      resetFolderDrag();
    },
    [
      draggedEntryId,
      draggedFolderId,
      entries,
      folderDropTarget,
      folders,
      lorebookId,
      onReorderEntries,
      onReorderFolders,
      resetEntryDrag,
      resetFolderDrag,
    ],
  );

  const handleFolderBodyDragOver = useCallback(
    (targetFolderId: string, event: ReactDragEvent<HTMLDivElement>) => {
      if (draggedEntryId) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDropFolderId(targetFolderId);
        setDropRoot(false);
        return;
      }
      if (!draggedFolderId || draggedFolderId === targetFolderId) return;
      event.stopPropagation();
      if (!canReparentFolder(folders, draggedFolderId, targetFolderId).ok) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setFolderDropTarget((prev) =>
        prev?.id === targetFolderId && prev.zone === "inside" ? prev : { id: targetFolderId, zone: "inside" },
      );
      setFolderDropRoot(false);
    },
    [draggedEntryId, draggedFolderId, folders],
  );

  const handleFolderBodyDrop = useCallback(
    (targetFolderId: string, event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();

      if (draggedEntryId && lorebookId) {
        const currentIds = getContainerEntryIds(entries, targetFolderId).filter((id) => id !== draggedEntryId);
        onReorderEntries({
          lorebookId,
          entryIds: [...currentIds, draggedEntryId],
          folderId: targetFolderId,
        });
        resetEntryDrag();
        return;
      }

      if (draggedFolderId && draggedFolderId !== targetFolderId && lorebookId) {
        if (canReparentFolder(folders, draggedFolderId, targetFolderId).ok) {
          const childIds = getSiblingFolderIds(folders, targetFolderId).filter((id) => id !== draggedFolderId);
          onReorderFolders({
            lorebookId,
            folderIds: [...childIds, draggedFolderId],
            parentFolderId: targetFolderId,
          });
        }
        resetFolderDrag();
      }
    },
    [
      draggedEntryId,
      draggedFolderId,
      entries,
      folders,
      lorebookId,
      onReorderEntries,
      onReorderFolders,
      resetEntryDrag,
      resetFolderDrag,
    ],
  );

  const handleRootDragOver = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (draggedEntryId) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropRoot(true);
        setDropFolderId(null);
        return;
      }
      if (draggedFolderId && canReparentFolder(folders, draggedFolderId, null).ok) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setFolderDropRoot(true);
        setFolderDropTarget(null);
      }
    },
    [draggedEntryId, draggedFolderId, folders],
  );

  const handleRootDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (draggedEntryId && lorebookId) {
        const rootIds = getContainerEntryIds(entries, null).filter((id) => id !== draggedEntryId);
        onReorderEntries({
          lorebookId,
          entryIds: [...rootIds, draggedEntryId],
          folderId: null,
        });
        resetEntryDrag();
        return;
      }
      if (draggedFolderId && lorebookId) {
        if (canReparentFolder(folders, draggedFolderId, null).ok) {
          const rootFolderIds = getSiblingFolderIds(folders, null).filter((id) => id !== draggedFolderId);
          onReorderFolders({
            lorebookId,
            folderIds: [...rootFolderIds, draggedFolderId],
            parentFolderId: null,
          });
        }
        resetFolderDrag();
      }
    },
    [
      draggedEntryId,
      draggedFolderId,
      entries,
      folders,
      lorebookId,
      onReorderEntries,
      onReorderFolders,
      resetEntryDrag,
      resetFolderDrag,
    ],
  );

  const handleFolderDragEnd = useCallback(() => {
    resetFolderDrag();
  }, [resetFolderDrag]);

  return {
    canReorderEntries,
    canReorderFolders,
    draggedEntryId,
    dropTarget,
    dropFolderId,
    dropRoot,
    draggedFolderId,
    folderDropTarget,
    folderDropRoot,
    entryDragReadyRef,
    folderDragReadyRef,
    entryListRef,
    resetEntryDrag,
    resetFolderDrag,
    handleEntryDragHandleMouseDown,
    handleEntryDragStart,
    handleEntryDragOver,
    handleEntryDrop,
    handleEntryDragEnd,
    handleFolderDragHandleMouseDown,
    handleFolderDragStart,
    handleFolderHeaderDragOver,
    handleFolderHeaderDrop,
    handleFolderBodyDragOver,
    handleFolderBodyDrop,
    handleRootDragOver,
    handleRootDrop,
    handleFolderDragEnd,
  };
}
