import { useRef } from "react";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { Modal } from "../../../../shared/components/ui/Modal";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useCharacterImportFlow } from "../hooks/use-character-import-flow";
import { CharacterImportDropZone } from "./CharacterImportDropZone";
import { CharacterImportLorebookPrompt } from "./CharacterImportLorebookPrompt";
import { CharacterImportOptionsPanel } from "./CharacterImportOptionsPanel";
import { CharacterImportStatusPanel } from "./CharacterImportStatusPanel";

interface ImportCharacterModalProps {
  open: boolean;
  onClose: () => void;
}

export function ImportCharacterModal({ open, onClose }: ImportCharacterModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const openModal = useUIStore((s) => s.openModal);
  const {
    characters,
    status,
    results,
    dragOver,
    dropError,
    pendingLorebookChoice,
    tagImportMode,
    setTagImportMode,
    importMode,
    setImportMode,
    targetCharacterId,
    setTargetCharacterId,
    handleFiles,
    handleDrop,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    reset,
  } = useCharacterImportFlow(open);

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleOpenCardCheck = () => {
    reset();
    openModal("card-check");
  };

  return (
    <Modal open={open} onClose={handleClose} title="Import Character" width="max-w-lg">
      <div className="flex flex-col gap-4">
        {pendingLorebookChoice && (
          <CharacterImportLorebookPrompt
            files={pendingLorebookChoice.files}
            previews={pendingLorebookChoice.previews}
            onChoose={(files, importEmbeddedLorebook) => void handleFiles(files, importEmbeddedLorebook)}
          />
        )}

        <CharacterImportOptionsPanel
          importMode={importMode}
          onImportModeChange={setImportMode}
          targetCharacterId={targetCharacterId}
          onTargetCharacterIdChange={setTargetCharacterId}
          characters={characters}
          tagImportMode={tagImportMode}
          onTagImportModeChange={setTagImportMode}
        />

        <CharacterImportDropZone
          dragOver={dragOver}
          onDrop={handleDrop}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onClick={() => fileRef.current?.click()}
        />

        {dropError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{dropError}</span>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept=".json,.png,.marinara,.charx"
          multiple
          className="hidden"
          onChange={(event) => {
            void handleFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />

        <CharacterImportStatusPanel status={status} results={results} />

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={handleOpenCardCheck}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <ShieldCheck size="0.8125rem" aria-hidden="true" />
            <span>Check my cards</span>
          </button>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
