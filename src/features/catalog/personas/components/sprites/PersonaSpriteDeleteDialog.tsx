import { Loader2, Trash2 } from "lucide-react";

import { Modal } from "../../../../../shared/components/ui/Modal";
import type { SpriteInfo } from "../../../sprites/index";
import type { PersonaSpriteCategory } from "../../lib/persona-sprites-model";

interface PersonaSpriteDeleteDialogProps {
  deleteSpriteRequest: SpriteInfo | null;
  deletingSprites: "single" | "all" | null;
  category: PersonaSpriteCategory;
  visibleSpriteCount: number;
  displayExpression: (expression: string) => string;
  onClose: () => void;
  onDeleteSingle: (expression: string) => void;
  onDeleteAll: () => void;
}

export function PersonaSpriteDeleteDialog({
  deleteSpriteRequest,
  deletingSprites,
  category,
  visibleSpriteCount,
  displayExpression,
  onClose,
  onDeleteSingle,
  onDeleteAll,
}: PersonaSpriteDeleteDialogProps) {
  if (!deleteSpriteRequest) return null;

  const isBusy = deletingSprites !== null;
  const deleteAllLabel = category === "full-body" ? "Delete All Full-Body" : "Delete All Expressions";

  return (
    <Modal
      open
      onClose={() => {
        if (!isBusy) onClose();
      }}
      title="Delete Sprite"
      width="max-w-sm"
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          Delete sprite for &quot;{displayExpression(deleteSpriteRequest.expression)}&quot;?
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <div>
            {visibleSpriteCount > 1 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onDeleteAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-1.5 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingSprites === "all" ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 size="0.75rem" aria-hidden="true" />
                )}
                <span>{deleteAllLabel}</span>
              </button>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onDeleteSingle(deleteSpriteRequest.expression)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--destructive)] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deletingSprites === "single" ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 size="0.75rem" aria-hidden="true" />
              )}
              <span>Delete</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
