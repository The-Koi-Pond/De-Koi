import { useCallback, useState } from "react";
import { toast } from "sonner";

import { exportApi } from "../../../../shared/api/export-api";
import type { ExportFormatChoice } from "../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toastExportError, triggerDownloadWithToast } from "../../../shared/lib/export-feedback";
import type { ParsedCharacterRow } from "../lib/characters-panel-model";

type DeleteCharacterMutation = {
  mutateAsync: (id: string) => Promise<unknown>;
};

export function useCharactersPanelSelection({
  sortedCharacters,
  deleteCharacter,
}: {
  sortedCharacters: readonly ParsedCharacterRow[];
  deleteCharacter: DeleteCharacterMutation;
}) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<Set<string>>(() => new Set());
  const [exportingSelected, setExportingSelected] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [includeMemoriesInExport, setIncludeMemoriesInExport] = useState(false);

  const toggleSelection = useCallback((characterId: string) => {
    setSelectedCharacterIds((current) => {
      const next = new Set(current);
      if (next.has(characterId)) next.delete(characterId);
      else next.add(characterId);
      return next;
    });
  }, []);

  const selectAllVisible = useCallback(() => {
    setSelectedCharacterIds(new Set(sortedCharacters.map((character) => character.id)));
  }, [sortedCharacters]);

  const clearSelection = useCallback(() => {
    setSelectedCharacterIds(new Set());
  }, []);

  const enterSelectionMode = useCallback(() => {
    setSelectionMode(true);
    setSelectedCharacterIds(new Set());
  }, []);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedCharacterIds(new Set());
    setExportDialogOpen(false);
    setIncludeMemoriesInExport(false);
  }, []);

  const handleExportSelected = useCallback(
    async (format: ExportFormatChoice) => {
      const ids = Array.from(selectedCharacterIds);
      if (ids.length === 0 || exportingSelected) return;

      const includeMemories = includeMemoriesInExport;
      setExportDialogOpen(false);
      setExportingSelected(true);
      try {
        const payload = await exportApi.charactersBulk(
          ids,
          format,
          format === "native" ? { includeMemories } : undefined,
        );
        triggerDownloadWithToast(payload, `Exported ${ids.length} character${ids.length === 1 ? "" : "s"}.`);
        exitSelectionMode();
      } catch (error) {
        toastExportError(error, "Couldn't export selected characters. Try again.");
      } finally {
        setExportingSelected(false);
        setIncludeMemoriesInExport(false);
      }
    },
    [exitSelectionMode, exportingSelected, includeMemoriesInExport, selectedCharacterIds],
  );

  const handleDeleteSelected = useCallback(async () => {
    const ids = Array.from(selectedCharacterIds);
    if (ids.length === 0) return;

    const confirmed = await showConfirmDialog({
      title: "Delete Characters",
      message: `Delete ${ids.length} selected character${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    const settled = await Promise.allSettled(ids.map((id) => deleteCharacter.mutateAsync(id)));
    const failedIds: string[] = [];
    let deletedCount = 0;
    settled.forEach((result, index) => {
      if (result.status === "fulfilled") deletedCount += 1;
      else failedIds.push(ids[index]!);
    });

    if (failedIds.length === 0) {
      toast.success(`Deleted ${deletedCount} character${deletedCount === 1 ? "" : "s"}.`);
      exitSelectionMode();
    } else if (deletedCount > 0) {
      setSelectedCharacterIds(new Set(failedIds));
      toast.warning(
        `Deleted ${deletedCount} character${deletedCount === 1 ? "" : "s"}; ${failedIds.length} couldn't be deleted.`,
      );
    } else {
      setSelectedCharacterIds(new Set(failedIds));
      toast.error("Couldn't delete the selected characters. Try again.");
    }
  }, [deleteCharacter, exitSelectionMode, selectedCharacterIds]);

  return {
    clearSelection,
    enterSelectionMode,
    exitSelectionMode,
    exportDialogOpen,
    exportingSelected,
    handleDeleteSelected,
    handleExportSelected,
    includeMemoriesInExport,
    selectAllVisible,
    selectedCharacterIds,
    selectionMode,
    setExportDialogOpen,
    setIncludeMemoriesInExport,
    toggleSelection,
  };
}
