import { Crop, Download, Image as ImageIcon, Trash2, Upload, Wand2 } from "lucide-react";

import type { SpriteInfo } from "../../../sprites/index";
import type { PersonaSpriteCategory } from "../../lib/persona-sprites-model";

interface PersonaSpriteGridProps {
  sprites: readonly SpriteInfo[];
  isLoading: boolean;
  category: PersonaSpriteCategory;
  displayExpression: (expression: string) => string;
  onOpenWandCleanup: (sprite: SpriteInfo) => void;
  onOpenFrame: (sprite: SpriteInfo) => void;
  onDownload: (sprite: SpriteInfo) => void;
  onReplace: (sprite: SpriteInfo) => void;
  onRequestDelete: (sprite: SpriteInfo) => void;
}

export function PersonaSpriteGrid({
  sprites,
  isLoading,
  category,
  displayExpression,
  onOpenWandCleanup,
  onOpenFrame,
  onDownload,
  onReplace,
  onRequestDelete,
}: PersonaSpriteGridProps) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="shimmer aspect-[3/4] rounded-xl" />
        ))}
      </div>
    );
  }

  if (sprites.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-[var(--border)] px-4 py-10 text-center">
        <ImageIcon size="1.5rem" className="text-[var(--muted-foreground)]/60" aria-hidden="true" />
        <p className="text-xs font-medium text-[var(--foreground)]">No sprites yet</p>
        <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
          {category === "full-body"
            ? "Upload or generate full-body poses for your persona."
            : "Upload or generate facial expression portraits for your persona."}
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {sprites.map((sprite) => {
        const label = displayExpression(sprite.expression);
        return (
          <div
            key={sprite.expression}
            className="group relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60"
          >
            <button
              type="button"
              onClick={() => onOpenWandCleanup(sprite)}
              title="Open wand cleanup"
              aria-label={`Open wand cleanup for ${label}`}
              className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--background)]/40 p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
            >
              <img src={sprite.url} alt={label} loading="lazy" className="h-full w-full object-contain" />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-lg bg-black/60 text-white opacity-0 shadow-sm backdrop-blur-sm transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
              >
                <Wand2 size="0.75rem" />
              </span>
            </button>

            <div className="flex min-w-0 flex-col border-t border-[var(--border)]/60 bg-[var(--card)]/70">
              <div className="truncate px-2.5 py-1.5 text-center text-xs font-medium text-[var(--foreground)]">
                {label}
              </div>

              <div className="grid grid-cols-4 border-t border-[var(--border)]/50 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                <button
                  type="button"
                  onClick={() => onOpenFrame(sprite)}
                  title="Frame"
                  aria-label={`Frame ${label}`}
                  className="flex h-8 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <Crop size="0.75rem" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(sprite)}
                  title="Download"
                  aria-label={`Download ${label}`}
                  className="flex h-8 items-center justify-center border-l border-[var(--border)]/50 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <Download size="0.75rem" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onReplace(sprite)}
                  title="Replace"
                  aria-label={`Replace ${label}`}
                  className="flex h-8 items-center justify-center border-l border-[var(--border)]/50 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <Upload size="0.75rem" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onRequestDelete(sprite)}
                  title="Delete"
                  aria-label={`Delete ${label}`}
                  className="flex h-8 items-center justify-center border-l border-[var(--border)]/50 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                >
                  <Trash2 size="0.75rem" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
