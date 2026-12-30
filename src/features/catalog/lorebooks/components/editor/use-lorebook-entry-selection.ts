import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Lorebook, LorebookEntry, LorebookFolder } from "../../../../../engine/contracts/types/lorebook";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { collectHiddenFolderIds } from "../../lib/lorebook-folder-tree";

interface UseLorebookEntrySelectionParams {
  lorebookId: string | null;
  lorebooks: Lorebook[];
  entries: LorebookEntry[];
  filteredEntries: LorebookEntry[];
  folders: LorebookFolder[];
  showFolderGrouping: boolean;
  collapsedFolderIds: ReadonlySet<string>;
  onTransferEntries: (vars: {
    sourceLorebookId: string;
    targetLorebookId: string;
    entryIds: string[];
    operation: "copy" | "move";
  }) => Promise<{ transferred: number }>;
  onUnvectorizeEntries: (vars: { lorebookId: string; entryIds?: string[] }) => Promise<{ cleared: number }>;
}

export function useLorebookEntrySelection({
  lorebookId,
  lorebooks,
  entries,
  filteredEntries,
  folders,
  showFolderGrouping,
  collapsedFolderIds,
  onTransferEntries,
  onUnvectorizeEntries,
}: UseLorebookEntrySelectionParams) {
  const [entrySelectionMode, setEntrySelectionMode] = useState(false);
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(() => new Set());
  const [entryTransferTargetId, setEntryTransferTargetId] = useState("");

  const transferTargetLorebooks = useMemo(
    () => lorebooks.filter((lorebook) => lorebook.id !== lorebookId).sort((a, b) => a.name.localeCompare(b.name)),
    [lorebookId, lorebooks],
  );

  const hiddenFolderIds = useMemo(
    () => collectHiddenFolderIds(folders, collapsedFolderIds),
    [folders, collapsedFolderIds],
  );

  const visibleEntryIds = useMemo(() => {
    if (!showFolderGrouping) {
      return filteredEntries.map((entry) => entry.id);
    }
    return filteredEntries
      .filter((entry) => !entry.folderId || !hiddenFolderIds.has(entry.folderId))
      .map((entry) => entry.id);
  }, [filteredEntries, hiddenFolderIds, showFolderGrouping]);

  // Reset selection when switching lorebooks.
  useEffect(() => {
    setEntrySelectionMode(false);
    setSelectedEntryIds(new Set());
  }, [lorebookId]);

  // Keep transfer target pointed at a valid lorebook.
  useEffect(() => {
    if (transferTargetLorebooks.length === 0) {
      if (entryTransferTargetId) setEntryTransferTargetId("");
      return;
    }
    if (!entryTransferTargetId || !transferTargetLorebooks.some((lb) => lb.id === entryTransferTargetId)) {
      setEntryTransferTargetId(transferTargetLorebooks[0].id);
    }
  }, [entryTransferTargetId, transferTargetLorebooks]);

  // Prune deleted entries from the current selection.
  useEffect(() => {
    const validIds = new Set(entries.map((entry) => entry.id));
    setSelectedEntryIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [entries]);

  const toggleEntrySelectionMode = useCallback(() => {
    setEntrySelectionMode((prev) => {
      if (prev) setSelectedEntryIds(new Set());
      return !prev;
    });
  }, []);

  const selectAllVisibleEntries = useCallback(() => {
    setSelectedEntryIds(new Set(visibleEntryIds));
  }, [visibleEntryIds]);

  const clearEntrySelection = useCallback(() => {
    setSelectedEntryIds(new Set());
  }, []);

  const exitEntrySelectionMode = useCallback(() => {
    setEntrySelectionMode(false);
    setSelectedEntryIds(new Set());
  }, []);

  const toggleEntrySelection = useCallback((entryId: string) => {
    setSelectedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  }, []);

  const transferSelectedEntries = useCallback(
    async (operation: "copy" | "move") => {
      if (!lorebookId || !entryTransferTargetId || selectedEntryIds.size === 0) return;
      const targetLorebook = transferTargetLorebooks.find((lb) => lb.id === entryTransferTargetId);
      const targetName = targetLorebook?.name ?? "target lorebook";
      const ids = Array.from(selectedEntryIds);

      if (operation === "move") {
        const confirmed = await showConfirmDialog({
          title: "Move Entries",
          message: `Move ${ids.length} ${ids.length === 1 ? "entry" : "entries"} to "${targetName}"?`,
          confirmLabel: "Move",
        });
        if (!confirmed) return;
      }

      try {
        const result = await onTransferEntries({
          sourceLorebookId: lorebookId,
          targetLorebookId: entryTransferTargetId,
          entryIds: ids,
          operation,
        });
        const verb = operation === "move" ? "Moved" : "Copied";
        toast.success(
          `${verb} ${result.transferred} ${result.transferred === 1 ? "entry" : "entries"} to "${targetName}".`,
        );
        exitEntrySelectionMode();
      } catch (error) {
        toast.error(
          toUserMessage(error, {
            fallback: `Couldn't ${operation} selected entries. Try again.`,
          }),
        );
      }
    },
    [
      entryTransferTargetId,
      exitEntrySelectionMode,
      lorebookId,
      onTransferEntries,
      selectedEntryIds,
      transferTargetLorebooks,
    ],
  );

  const unvectorizeSelectedEntries = useCallback(async () => {
    if (!lorebookId || selectedEntryIds.size === 0) return;
    const vectorizedIds = entries
      .filter((entry) => selectedEntryIds.has(entry.id) && Array.isArray(entry.embedding) && entry.embedding.length > 0)
      .map((entry) => entry.id);

    if (vectorizedIds.length === 0) {
      toast.info("No selected entries are vectorized.");
      return;
    }

    const confirmed = await showConfirmDialog({
      title: "Unvectorize Selected Entries",
      message: `Remove stored embeddings from ${vectorizedIds.length} vectorized ${
        vectorizedIds.length === 1 ? "entry" : "entries"
      }?`,
      confirmLabel: "Unvectorize",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      const result = await onUnvectorizeEntries({
        lorebookId,
        entryIds: vectorizedIds,
      });
      toast.success(`Cleared embeddings from ${result.cleared} ${result.cleared === 1 ? "entry" : "entries"}.`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't unvectorize selected entries. Try again." }));
    }
  }, [entries, lorebookId, onUnvectorizeEntries, selectedEntryIds]);

  return {
    entrySelectionMode,
    selectedEntryIds,
    visibleEntryIds,
    transferTargetLorebooks,
    entryTransferTargetId,
    setEntryTransferTargetId,
    toggleEntrySelectionMode,
    selectAllVisibleEntries,
    clearEntrySelection,
    exitEntrySelectionMode,
    toggleEntrySelection,
    transferSelectedEntries,
    unvectorizeSelectedEntries,
  };
}
