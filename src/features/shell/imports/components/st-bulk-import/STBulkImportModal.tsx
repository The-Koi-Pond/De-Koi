import { useCallback } from "react";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { useSTBulkImportController } from "../../hooks/use-st-bulk-import-controller";
import { STBulkDoneStep } from "./STBulkDoneStep";
import { STBulkInputStep } from "./STBulkInputStep";
import { STBulkPreviewStep } from "./STBulkPreviewStep";
import { STBulkProgressStep } from "./STBulkProgressStep";

interface STBulkImportModalProps {
  open: boolean;
  onClose: () => void;
}

export function STBulkImportModal({ open, onClose }: STBulkImportModalProps) {
  const controller = useSTBulkImportController();

  const handleClose = useCallback(() => {
    if (controller.phase === "importing") return;
    controller.reset();
    onClose();
  }, [controller, onClose]);

  return (
    <Modal open={open} onClose={handleClose} title="Import from SillyTavern" width="max-w-3xl">
      {(controller.phase === "input" || controller.phase === "scanning") && (
        <STBulkInputStep
          folderPath={controller.folderPath}
          phase={controller.phase}
          picking={controller.picking}
          error={controller.error}
          showFolderBrowser={controller.showFolderBrowser}
          browserPath={controller.browserPath}
          browserFolders={controller.browserFolders}
          browserLoading={controller.browserLoading}
          onFolderPathChange={controller.setFolderPath}
          onScan={controller.scan}
          onBrowse={controller.browse}
          onLoadDirectory={controller.loadDirectory}
          onSelectBrowserFolder={controller.selectBrowserFolder}
        />
      )}

      {controller.phase === "preview" && controller.scanResult && (
        <STBulkPreviewStep
          scanResult={controller.scanResult}
          selection={controller.selection}
          builtinPresetCount={controller.builtinPresetCount}
          selectedCount={controller.selectedCount}
          hasAnySelected={controller.hasAnySelected}
          characterTagImportMode={controller.characterTagImportMode}
          error={controller.error}
          onCharacterTagImportModeChange={controller.setCharacterTagImportMode}
          onUpdateCategorySelection={controller.updateCategorySelection}
          onToggleCategoryItem={controller.toggleCategoryItem}
          onReset={controller.reset}
          onImportSelected={controller.importSelected}
        />
      )}

      {controller.phase === "importing" && <STBulkProgressStep progress={controller.progress} />}

      {controller.phase === "done" && controller.importResult && (
        <STBulkDoneStep
          importResult={controller.importResult}
          cardCheck={controller.cardCheck}
          onReset={controller.reset}
          onClose={handleClose}
        />
      )}
    </Modal>
  );
}
