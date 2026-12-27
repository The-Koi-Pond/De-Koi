import { useState } from "react";
import { Download, FolderInput, Trash2 } from "lucide-react";

import type { BulkChatExportFormat } from "../../../features/catalog/chats/sidebar";

export interface BatchDeleteProgress {
  done: number;
  total: number;
}

export interface ChatSidebarBatchBarProps {
  selectedCount: number;
  totalSelectableCount: number;
  hasFolders: boolean;
  isExporting: boolean;
  deleteProgress: BatchDeleteProgress | null;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenMoveModal: () => void;
  onExport: (format: BulkChatExportFormat) => void;
  onDeleteSelected: () => void;
}

const EXPORT_FORMATS: ReadonlyArray<{ format: BulkChatExportFormat; label: string }> = [
  { format: "jsonl", label: "Transcript JSONL ZIP" },
  { format: "text", label: "Text ZIP" },
  { format: "native", label: "Native JSON" },
];

export function ChatSidebarBatchBar({
  selectedCount,
  totalSelectableCount,
  hasFolders,
  isExporting,
  deleteProgress,
  onSelectAll,
  onClearSelection,
  onOpenMoveModal,
  onExport,
  onDeleteSelected,
}: ChatSidebarBatchBarProps) {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const deleting = deleteProgress !== null;
  const actionsDisabled = selectedCount === 0 || deleting;

  return (
    <div className="mari-sidebar-footer relative border-t border-[var(--border)]/50 bg-[var(--sidebar)] px-3 py-2">
      {deleting ? (
        <div role="status" aria-live="polite" className="text-xs font-medium text-[var(--muted-foreground)]">
          Deleting… {deleteProgress.done} of {deleteProgress.total} done
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-[0.6875rem]">
          <span className="font-medium text-[var(--foreground)]">{selectedCount} selected</span>
          <div className="flex items-center gap-2">
            {selectedCount < totalSelectableCount && (
              <button
                type="button"
                onClick={onSelectAll}
                className="text-[var(--primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                Select all
              </button>
            )}
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {exportMenuOpen && !actionsDisabled && (
        <div
          role="menu"
          aria-label="Export format"
          className="absolute bottom-full left-3 right-3 z-40 mb-1 rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1 shadow-xl"
        >
          {EXPORT_FORMATS.map((option) => (
            <button
              key={option.format}
              type="button"
              role="menuitem"
              onClick={() => {
                setExportMenuOpen(false);
                onExport(option.format);
              }}
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        {hasFolders && (
          <button
            type="button"
            disabled={actionsDisabled}
            onClick={() => {
              setExportMenuOpen(false);
              onOpenMoveModal();
            }}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FolderInput size="0.75rem" aria-hidden="true" />
            Move
          </button>
        )}
        <button
          type="button"
          disabled={actionsDisabled || isExporting}
          aria-expanded={exportMenuOpen}
          aria-haspopup="menu"
          onClick={() => setExportMenuOpen((open) => !open)}
          className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Download size="0.75rem" aria-hidden="true" />
          Export
        </button>
        <button
          type="button"
          disabled={actionsDisabled}
          onClick={() => {
            setExportMenuOpen(false);
            onDeleteSelected();
          }}
          className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--destructive)]/15 px-2 py-1.5 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/25 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Trash2 size="0.75rem" aria-hidden="true" />
          Delete
        </button>
      </div>
    </div>
  );
}
