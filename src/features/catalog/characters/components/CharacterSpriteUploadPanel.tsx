import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  Download,
  FolderUp,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";

import { cn } from "../../../../shared/lib/utils";
import type { SpriteCategory } from "../lib/character-sprites-model";

interface CharacterSpriteUploadPanelProps {
  category: SpriteCategory;
  onCategoryChange: (category: SpriteCategory) => void;
  newExpression: string;
  onNewExpressionChange: (value: string) => void;
  uploading: boolean;
  folderProgress: { done: number; total: number } | null;
  cleaningSprites: boolean;
  exportingSprites: boolean;
  restoringCleanup: boolean;
  visibleSpritesCount: number;
  totalSpritesCount: number;
  savedCleanupStrength: number;
  onSavedCleanupStrengthChange: (value: number) => void;
  lastCleanupRestorePointId: string | null;
  lastEditedSprite: string | null;
  spriteGenerationUnavailable: string | null;
  backgroundCleanupUnavailable: string | null;
  cleanupEngineUnavailable: string | null;
  suggestedExpressions: readonly string[];
  onOpenGenerate: () => void;
  onTriggerFolderUpload: () => void;
  onCleanBackgrounds: () => void;
  onExportCategory: () => void;
  onExportAll: () => void;
  onRestoreLastCleanup: () => void;
  onTriggerSingleUpload: () => void;
  onQuickAdd: (expression: string) => void;
}

export function CharacterSpriteUploadPanel({
  category,
  onCategoryChange,
  newExpression,
  onNewExpressionChange,
  uploading,
  folderProgress,
  cleaningSprites,
  exportingSprites,
  restoringCleanup,
  visibleSpritesCount,
  totalSpritesCount,
  savedCleanupStrength,
  onSavedCleanupStrengthChange,
  lastCleanupRestorePointId,
  lastEditedSprite,
  spriteGenerationUnavailable,
  backgroundCleanupUnavailable,
  cleanupEngineUnavailable,
  suggestedExpressions,
  onOpenGenerate,
  onTriggerFolderUpload,
  onCleanBackgrounds,
  onExportCategory,
  onExportAll,
  onRestoreLastCleanup,
  onTriggerSingleUpload,
  onQuickAdd,
}: CharacterSpriteUploadPanelProps) {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExportMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [exportMenuOpen]);

  const capabilityNotice = spriteGenerationUnavailable ?? backgroundCleanupUnavailable ?? cleanupEngineUnavailable;

  const actionButtonClass =
    "inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 max-md:flex-1 max-md:basis-[calc(50%-0.25rem)]";

  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-1">
        <button
          type="button"
          onClick={() => onCategoryChange("expressions")}
          aria-pressed={category === "expressions"}
          className={cn(
            "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            category === "expressions"
              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          Facial Expressions
        </button>
        <button
          type="button"
          onClick={() => onCategoryChange("full-body")}
          aria-pressed={category === "full-body"}
          className={cn(
            "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            category === "full-body"
              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          Full-body
        </button>
      </div>

      <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-[var(--foreground)]">Add Sprite</h4>

          <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
            <button
              type="button"
              onClick={onOpenGenerate}
              disabled={Boolean(spriteGenerationUnavailable)}
              className={cn(
                actionButtonClass,
                "border-[var(--primary)]/35 bg-[var(--primary)]/15 text-[var(--primary)] hover:bg-[var(--primary)]/25",
              )}
            >
              <Sparkles size="0.75rem" aria-hidden="true" />
              <span className="truncate">Generate Sprite</span>
            </button>

            <button
              type="button"
              onClick={onTriggerFolderUpload}
              disabled={Boolean(folderProgress)}
              className={actionButtonClass}
            >
              <FolderUp size="0.75rem" aria-hidden="true" />
              <span className="truncate">Upload Folder</span>
            </button>

            <button
              type="button"
              onClick={onCleanBackgrounds}
              disabled={cleaningSprites || Boolean(backgroundCleanupUnavailable) || visibleSpritesCount === 0}
              className={actionButtonClass}
            >
              {cleaningSprites ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Wand2 size="0.75rem" aria-hidden="true" />
              )}
              <span className="truncate">{cleaningSprites ? "Cleaning..." : "Clean Backgrounds"}</span>
            </button>

            <div ref={exportMenuRef} className="relative max-md:flex-1 max-md:basis-[calc(50%-0.25rem)]">
              <button
                type="button"
                onClick={() => setExportMenuOpen((open) => !open)}
                disabled={exportingSprites || totalSpritesCount === 0}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {exportingSprites ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download size="0.75rem" aria-hidden="true" />
                )}
                <span className="truncate">{exportingSprites ? "Exporting..." : "Export"}</span>
                <ChevronDown
                  size="0.6875rem"
                  aria-hidden="true"
                  className={cn("shrink-0 transition-transform", exportMenuOpen && "rotate-180")}
                />
              </button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+0.35rem)] z-30 min-w-44 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1 shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={visibleSpritesCount === 0}
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportCategory();
                    }}
                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {category === "full-body" ? "Full-body only" : "Expressions only"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={totalSpritesCount === 0}
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportAll();
                    }}
                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    All sprites
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/50 px-3 py-2">
          <div className="mb-1 flex items-center justify-between text-[0.6875rem]">
            <span className="font-medium text-[var(--foreground)]">Cleanup Strength</span>
            <span className="tabular-nums text-[var(--muted-foreground)]">{savedCleanupStrength}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={savedCleanupStrength}
            onChange={(event) => onSavedCleanupStrengthChange(Number(event.target.value))}
            aria-label="Cleanup strength"
            className="w-full accent-[var(--primary)]"
          />
          <div className="mt-0.5 flex items-center justify-between text-[0.625rem] text-[var(--muted-foreground)]">
            <span>Soft</span>
            <span>Aggressive</span>
          </div>
        </div>

        {folderProgress && (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-2 text-xs text-[var(--primary)]">
            <Loader2 size="0.8125rem" className="shrink-0 animate-spin" aria-hidden="true" />
            <span>
              Uploading folder ({folderProgress.done}/{folderProgress.total})…
            </span>
          </div>
        )}

        {cleaningSprites && (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-2 text-xs text-[var(--primary)]">
            <Loader2 size="0.8125rem" className="shrink-0 animate-spin" aria-hidden="true" />
            <span>Cleaning sprite backgrounds…</span>
          </div>
        )}

        {lastCleanupRestorePointId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/70 px-3 py-2 text-xs">
            <span className="text-[var(--muted-foreground)]">
              {lastEditedSprite ? `Saved changes to "${lastEditedSprite}".` : "Background cleanup finished."}
            </span>
            <button
              type="button"
              disabled={restoringCleanup}
              onClick={onRestoreLastCleanup}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {restoringCleanup ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw size="0.75rem" aria-hidden="true" />
              )}
              <span>{lastEditedSprite ? "Undo Edit" : "Undo Cleanup"}</span>
            </button>
          </div>
        )}

        {capabilityNotice && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{capabilityNotice}</span>
          </div>
        )}

        <div className="flex gap-2">
          <input
            type="text"
            value={newExpression}
            onChange={(event) => onNewExpressionChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && newExpression.trim()) {
                event.preventDefault();
                onTriggerSingleUpload();
              }
            }}
            placeholder={
              category === "full-body"
                ? "Pose name (e.g. standing, sitting, wave)…"
                : "Expression name (e.g. happy, angry, blushing)…"
            }
            aria-label={category === "full-body" ? "Pose name" : "Expression name"}
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors placeholder:text-[var(--muted-foreground)]/60 focus:border-[var(--primary)]/50 focus:ring-1 focus:ring-[var(--primary)]/20"
          />
          <button
            type="button"
            onClick={onTriggerSingleUpload}
            disabled={!newExpression.trim() || uploading}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--primary)]/15 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {uploading ? (
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload size="0.75rem" aria-hidden="true" />
            )}
            <span>Upload</span>
          </button>
        </div>

        {category === "expressions" && suggestedExpressions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Quick add:</span>
            {suggestedExpressions.slice(0, 12).map((expression) => (
              <button
                key={expression}
                type="button"
                onClick={() => onQuickAdd(expression)}
                className="rounded-full border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-0.5 text-[0.6875rem] font-medium text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:bg-[var(--primary)]/10 hover:text-[var(--primary)]"
              >
                {expression}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
