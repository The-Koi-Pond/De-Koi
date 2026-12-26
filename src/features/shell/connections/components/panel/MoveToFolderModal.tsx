import { Check, Folder } from "lucide-react";
import type { ConnectionFolder } from "../../../../../engine/contracts/types/connection";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { cn } from "../../../../../shared/lib/utils";
import type { ConnectionRowData } from "./DefaultConnectionCards";

interface MoveToFolderModalProps {
  connection: ConnectionRowData | null;
  folders: ConnectionFolder[];
  onClose: () => void;
  onMove: (connectionId: string, folderId: string | null) => void;
}

export function MoveToFolderModal({ connection, folders, onClose, onMove }: MoveToFolderModalProps) {
  const currentFolderId = connection?.folderId ?? null;

  const choose = (folderId: string | null) => {
    if (!connection) return;
    onMove(connection.id, folderId);
    onClose();
  };

  return (
    <Modal open={Boolean(connection)} onClose={onClose} title="Move to Folder" width="max-w-xs">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => choose(null)}
          className={cn(
            "flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors",
            currentFolderId === null
              ? "bg-[var(--primary)]/15 font-medium text-[var(--foreground)]"
              : "text-[var(--foreground)] hover:bg-[var(--accent)]",
          )}
        >
          <span className="flex items-center gap-2">
            <Folder size="0.875rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
            Unfiled
          </span>
          {currentFolderId === null && <Check size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />}
        </button>

        {folders.map((folder) => {
          const isCurrent = currentFolderId === folder.id;
          return (
            <button
              key={folder.id}
              type="button"
              onClick={() => choose(folder.id)}
              className={cn(
                "flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors",
                isCurrent
                  ? "bg-[var(--primary)]/15 font-medium text-[var(--foreground)]"
                  : "text-[var(--foreground)] hover:bg-[var(--accent)]",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: folder.color || "#6b7280" }}
                />
                <span className="truncate">{folder.name}</span>
              </span>
              {isCurrent && <Check size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
