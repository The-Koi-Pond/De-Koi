import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { downloadPayloadFromApiValue, triggerDownload } from "../../../../../shared/api/download-payload";
import { showAlertDialog, showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { getErrorMessage, toUserMessage } from "../../../../../shared/lib/error-message";
import { downloadBlob, loadUrlBlob } from "../../../../../shared/lib/url-blob";
import { cn } from "../../../../../shared/lib/utils";
import type { ImageGenerationConnectionOption } from "../../../../../shared/types/image-generation";
import {
  restoreSpritePointAskingFirst,
  SpriteGenerationDialog,
  spriteKeys,
  useCleanupSavedSprites,
  useDeleteSprite,
  useExportSpritesArchive,
  usePersonaSprites,
  useRestoreSpriteCleanupPoint,
  useSpriteCapabilities,
  useUploadSprite,
  useUploadSprites,
  type SpriteInfo,
  type SpriteUploadItem,
} from "../../../sprites/index";
import {
  displaySpriteExpression,
  getExistingSpriteExpressions,
  getPortraitExpressionNames,
  getSuggestedSpriteExpressions,
  getVisibleSprites,
  normalizeSpriteExpression,
  type PersonaSpriteCategory,
} from "../../lib/persona-sprites-model";
import { PersonaSpriteDeleteDialog } from "./PersonaSpriteDeleteDialog";
import { PersonaSpriteEditors } from "./PersonaSpriteEditors";
import { PersonaSpriteGrid } from "./PersonaSpriteGrid";
import { PersonaSpriteUploadPanel } from "./PersonaSpriteUploadPanel";

const IMAGE_FILE_PATTERN = /\.(png|jpg|jpeg|gif|webp|avif)$/i;
const FOLDER_UPLOAD_BATCH_SIZE = 8;

interface PersonaSpritesTabProps {
  personaId: string;
  defaultAppearance?: string;
  defaultAvatarUrl?: string | null;
  imageConnections: ImageGenerationConnectionOption[];
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error(`Could not read ${file.name}.`));
      }
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export function PersonaSpritesTab({
  personaId,
  defaultAppearance,
  defaultAvatarUrl,
  imageConnections,
}: PersonaSpritesTabProps) {
  const qc = useQueryClient();

  const { data: allSprites = [], isLoading } = usePersonaSprites(personaId);
  const { data: capabilities } = useSpriteCapabilities();
  const uploadSprite = useUploadSprite();
  const uploadSprites = useUploadSprites();
  const deleteSprite = useDeleteSprite();
  const exportSpritesArchive = useExportSpritesArchive();
  const cleanupSavedSprites = useCleanupSavedSprites();
  const restoreSpriteCleanupPoint = useRestoreSpriteCleanupPoint();

  const [category, setCategory] = useState<PersonaSpriteCategory>("expressions");
  const [newExpression, setNewExpression] = useState("");
  const [savedCleanupStrength, setSavedCleanupStrength] = useState(35);
  const [folderProgress, setFolderProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastCleanupRestorePointId, setLastCleanupRestorePointId] = useState<string | null>(null);
  const [lastEditedSprite, setLastEditedSprite] = useState<string | null>(null);
  const [deleteSpriteRequest, setDeleteSpriteRequest] = useState<SpriteInfo | null>(null);
  const [deletingSprites, setDeletingSprites] = useState<"single" | "all" | null>(null);
  const [framingSprite, setFramingSprite] = useState<SpriteInfo | null>(null);
  const [applyingFrame, setApplyingFrame] = useState(false);
  const [wandCleanupSprite, setWandCleanupSprite] = useState<SpriteInfo | null>(null);
  const [applyingWandCleanup, setApplyingWandCleanup] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const pendingExpressionRef = useRef<string | null>(null);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    setFramingSprite(null);
    setWandCleanupSprite(null);
    setDeleteSpriteRequest(null);
    setLastCleanupRestorePointId(null);
    setLastEditedSprite(null);
  }, [personaId]);

  const displayExpression = useCallback(
    (expression: string) => displaySpriteExpression(expression, category),
    [category],
  );

  const portraitExpressionNames = useMemo(() => getPortraitExpressionNames(allSprites), [allSprites]);
  const visibleSprites = useMemo(() => getVisibleSprites(allSprites, category), [allSprites, category]);
  const existingExpressions = useMemo(
    () => getExistingSpriteExpressions(visibleSprites, category),
    [visibleSprites, category],
  );
  const suggestedExpressions = useMemo(() => getSuggestedSpriteExpressions(existingExpressions), [existingExpressions]);

  const spriteGenerationUnavailable =
    capabilities && !capabilities.spriteGenerationAvailable
      ? capabilities.reason || "Sprite generation is unavailable on this setup."
      : null;
  const backgroundCleanupUnavailable =
    capabilities && !capabilities.backgroundRemovalAvailable
      ? capabilities.reason || "Background cleanup is unavailable on this setup."
      : null;
  const cleanupEngineUnavailable =
    capabilities?.cleanupEngine && !capabilities.cleanupEngine.installed
      ? capabilities.cleanupEngine.reason || null
      : null;

  const rememberEditRestorePoint = useCallback(
    (restorePointId: string | undefined, expression: string) => {
      if (!restorePointId) return;
      setLastCleanupRestorePointId(restorePointId);
      setLastEditedSprite(displayExpression(expression));
    },
    [displayExpression],
  );

  const triggerSingleUploadForExpression = useCallback(
    (rawExpression: string, alreadyNormalized = false) => {
      const normalized = alreadyNormalized ? rawExpression : normalizeSpriteExpression(rawExpression, category);
      if (!normalized) {
        toast.error("Enter a valid expression or pose name first.");
        return;
      }
      pendingExpressionRef.current = normalized;
      fileInputRef.current?.click();
    },
    [category],
  );

  const handleSingleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    const expression = pendingExpressionRef.current;
    pendingExpressionRef.current = null;
    if (!file || !expression) return;

    try {
      const image = await readFileAsDataUrl(file);
      await uploadSprite.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        expression,
        image,
      });
      setNewExpression("");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't upload sprite. Try again." }));
    }
  };

  const handleFolderFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const folderCategory = category;
    const files = Array.from(event.target.files ?? []).filter((file) => IMAGE_FILE_PATTERN.test(file.name));
    event.target.value = "";

    if (files.length === 0) {
      toast.error("No supported image files found in that folder.");
      return;
    }

    const candidates = files
      .map((file) => {
        const baseName = file.name.replace(/\.[^.]+$/, "");
        const expression = normalizeSpriteExpression(baseName, folderCategory);
        return expression ? { file, expression } : null;
      })
      .filter((item): item is { file: File; expression: string } => item !== null);

    if (candidates.length === 0) {
      toast.error("No valid sprite names found in that folder.");
      return;
    }

    setFolderProgress({ done: 0, total: candidates.length });
    let importedCount = 0;
    let failedCount = 0;

    try {
      for (let start = 0; start < candidates.length; start += FOLDER_UPLOAD_BATCH_SIZE) {
        const slice = candidates.slice(start, start + FOLDER_UPLOAD_BATCH_SIZE);
        const batchItems: SpriteUploadItem[] = [];

        for (const item of slice) {
          try {
            const image = await readFileAsDataUrl(item.file);
            batchItems.push({ expression: item.expression, image });
          } catch {
            failedCount += 1;
          }
        }

        if (batchItems.length > 0) {
          const result = await uploadSprites.mutateAsync({
            spriteOwnerId: personaId,
            ownerType: "persona",
            sprites: batchItems,
          });
          importedCount += result.imported;
          failedCount += result.failed.length;
        }

        setFolderProgress({
          done: Math.min(start + slice.length, candidates.length),
          total: candidates.length,
        });
      }

      if (importedCount > 0 && failedCount === 0) {
        toast.success(`Uploaded ${importedCount} sprite${importedCount === 1 ? "" : "s"}.`);
      } else if (importedCount > 0) {
        toast.warning(`Uploaded ${importedCount} sprites, ${failedCount} failed.`);
      } else {
        toast.error("Couldn't upload sprites from that folder. Try again.");
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't upload sprite folder. Try again." }));
    } finally {
      setFolderProgress(null);
    }
  };

  const handleDeleteSingle = async (expression: string) => {
    setDeletingSprites("single");
    try {
      await deleteSprite.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        expression,
      });
      setFramingSprite((current) => (current?.expression === expression ? null : current));
      setWandCleanupSprite((current) => (current?.expression === expression ? null : current));
      setDeleteSpriteRequest(null);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete sprite. Try again." }));
    } finally {
      setDeletingSprites(null);
    }
  };

  const handleDeleteAllVisible = async () => {
    if (visibleSprites.length === 0) return;
    setDeletingSprites("all");
    let deletedCount = 0;
    let failedCount = 0;
    const targets = [...visibleSprites];

    try {
      for (const sprite of targets) {
        try {
          await deleteSprite.mutateAsync({
            spriteOwnerId: personaId,
            ownerType: "persona",
            expression: sprite.expression,
          });
          deletedCount += 1;
        } catch {
          failedCount += 1;
        }
      }

      if (deletedCount > 0) {
        setFramingSprite(null);
        setWandCleanupSprite(null);
      }

      if (failedCount === 0) {
        toast.success(`Deleted ${deletedCount} sprite${deletedCount === 1 ? "" : "s"}.`);
      } else if (deletedCount > 0) {
        toast.warning(`Deleted ${deletedCount} of ${targets.length} sprites. ${failedCount} failed.`);
      } else {
        toast.error("Couldn't delete those sprites. Try again.");
      }
      setDeleteSpriteRequest(null);
    } finally {
      setDeletingSprites(null);
    }
  };

  const handleDownloadSprite = async (sprite: SpriteInfo) => {
    try {
      const blob = await loadUrlBlob(sprite.url, { errorMessage: "Couldn't download sprite." });
      downloadBlob(blob, sprite.filename || `${sprite.expression}.png`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't download sprite. Try again." }));
    }
  };

  const handleExportArchive = async (scope: "category" | "all") => {
    try {
      const result = await exportSpritesArchive.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        ...(scope === "category" ? { expressions: visibleSprites.map((sprite) => sprite.expression) } : {}),
      });
      triggerDownload(downloadPayloadFromApiValue(result, "sprites.zip", "application/zip"));
    } catch (error) {
      await showAlertDialog({
        title: "Export Failed",
        message: toUserMessage(error, { fallback: "Couldn't export sprites. Try again." }),
        tone: "destructive",
      });
    }
  };

  const handleCleanBackgrounds = async () => {
    if (visibleSprites.length === 0 || cleanupSavedSprites.isPending) return;
    const modeLabel = category === "full-body" ? "full-body" : "expression";
    const confirmed = await showConfirmDialog({
      title: "Clean Backgrounds",
      message: `Clean backgrounds on ${visibleSprites.length} ${modeLabel} sprite${visibleSprites.length === 1 ? "" : "s"} at strength ${savedCleanupStrength}? A restore point will be saved so you can undo.`,
      confirmLabel: "Clean Backgrounds",
    });
    if (!confirmed) return;

    try {
      const result = await cleanupSavedSprites.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        expressions: visibleSprites.map((sprite) => sprite.expression),
        cleanupStrength: savedCleanupStrength,
        engine: "auto",
      });

      if (result.processed > 0) {
        setLastCleanupRestorePointId(result.restorePointId ?? null);
        setLastEditedSprite(null);
      }

      if (result.processed > 0 && result.failed.length === 0) {
        toast.success(`Cleaned ${result.processed} sprite${result.processed === 1 ? "" : "s"}.`);
      } else if (result.processed > 0) {
        toast.warning(`Cleaned ${result.processed} sprites, ${result.failed.length} failed.`);
      } else {
        toast.error(result.error || "Background cleanup failed. Try again.");
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Background cleanup failed. Try again." }));
    }
  };

  const handleRestoreLastCleanup = async () => {
    if (!lastCleanupRestorePointId || restoreSpriteCleanupPoint.isPending) return;
    try {
      const result = await restoreSpritePointAskingFirst(
        (overwriteChanged) =>
          restoreSpriteCleanupPoint.mutateAsync({
            spriteOwnerId: personaId,
            ownerType: "persona",
            restorePointId: lastCleanupRestorePointId,
            overwriteChanged,
          }),
        displayExpression,
      );
      if (!result) return;

      if (result.failed.length === 0) {
        setLastCleanupRestorePointId(null);
        setLastEditedSprite(null);
        toast.success(`Restored ${result.restored} sprite${result.restored === 1 ? "" : "s"}.`);
      } else {
        toast.warning(`Restored ${result.restored} sprites, ${result.failed.length} failed.`);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't restore previous sprites. Try again." }));
    }
  };

  const handleApplyFrame = async (dataUrl: string) => {
    if (!framingSprite) return;
    setApplyingFrame(true);
    try {
      const result = await uploadSprite.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        expression: framingSprite.expression,
        image: dataUrl,
        keepRestorePoint: true,
      });
      rememberEditRestorePoint(result.restorePointId, framingSprite.expression);
      toast.success(`Framed ${displayExpression(framingSprite.expression)} sprite.`);
      setFramingSprite(null);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't save framed sprite. Try again."));
    } finally {
      setApplyingFrame(false);
    }
  };

  const handleApplyWandCleanup = async (dataUrl: string) => {
    if (!wandCleanupSprite) return;
    setApplyingWandCleanup(true);
    try {
      const result = await uploadSprite.mutateAsync({
        spriteOwnerId: personaId,
        ownerType: "persona",
        expression: wandCleanupSprite.expression,
        image: dataUrl,
        keepRestorePoint: true,
      });
      rememberEditRestorePoint(result.restorePointId, wandCleanupSprite.expression);
      toast.success(`Cleaned ${displayExpression(wandCleanupSprite.expression)} sprite.`);
      setWandCleanupSprite(null);
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't save cleaned sprite. Try again."));
    } finally {
      setApplyingWandCleanup(false);
    }
  };

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => void handleSingleFileChange(event)}
      />
      <input
        ref={folderInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => void handleFolderFileChange(event)}
      />

      <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-1">
        <button
          type="button"
          onClick={() => setCategory("expressions")}
          aria-pressed={category === "expressions"}
          className={cn(
            "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            category === "expressions"
              ? "bg-emerald-500/15 text-emerald-400"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          Facial Expressions
        </button>
        <button
          type="button"
          onClick={() => setCategory("full-body")}
          aria-pressed={category === "full-body"}
          className={cn(
            "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            category === "full-body"
              ? "bg-emerald-500/15 text-emerald-400"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          Full-body
        </button>
      </div>

      <PersonaSpriteUploadPanel
        category={category}
        newExpression={newExpression}
        onNewExpressionChange={setNewExpression}
        uploading={uploadSprite.isPending}
        folderProgress={folderProgress}
        cleaningSprites={cleanupSavedSprites.isPending}
        exportingSprites={exportSpritesArchive.isPending}
        restoringCleanup={restoreSpriteCleanupPoint.isPending}
        visibleSpritesCount={visibleSprites.length}
        totalSpritesCount={allSprites.length}
        savedCleanupStrength={savedCleanupStrength}
        onSavedCleanupStrengthChange={setSavedCleanupStrength}
        lastCleanupRestorePointId={lastCleanupRestorePointId}
        lastEditedSprite={lastEditedSprite}
        spriteGenerationUnavailable={spriteGenerationUnavailable}
        backgroundCleanupUnavailable={backgroundCleanupUnavailable}
        cleanupEngineUnavailable={cleanupEngineUnavailable}
        suggestedExpressions={suggestedExpressions}
        onOpenGenerate={() => setGenerateOpen(true)}
        onTriggerFolderUpload={() => folderInputRef.current?.click()}
        onCleanBackgrounds={() => void handleCleanBackgrounds()}
        onExportCategory={() => void handleExportArchive("category")}
        onExportAll={() => void handleExportArchive("all")}
        onRestoreLastCleanup={() => void handleRestoreLastCleanup()}
        onTriggerSingleUpload={() => triggerSingleUploadForExpression(newExpression)}
        onQuickAdd={(expression) => {
          setNewExpression(expression);
          triggerSingleUploadForExpression(expression);
        }}
      />

      <PersonaSpriteEditors
        framingSprite={framingSprite}
        wandCleanupSprite={wandCleanupSprite}
        applyingFrame={applyingFrame}
        applyingWandCleanup={applyingWandCleanup}
        displayExpression={displayExpression}
        onApplyFrame={handleApplyFrame}
        onCloseFrame={() => setFramingSprite(null)}
        onApplyWandCleanup={handleApplyWandCleanup}
        onCloseWandCleanup={() => setWandCleanupSprite(null)}
      />

      <PersonaSpriteGrid
        sprites={visibleSprites}
        isLoading={isLoading}
        category={category}
        displayExpression={displayExpression}
        onOpenWandCleanup={(sprite) => {
          setFramingSprite(null);
          setWandCleanupSprite(sprite);
        }}
        onOpenFrame={(sprite) => {
          setWandCleanupSprite(null);
          setFramingSprite(sprite);
        }}
        onDownload={(sprite) => void handleDownloadSprite(sprite)}
        onReplace={(sprite) => triggerSingleUploadForExpression(sprite.expression, true)}
        onRequestDelete={(sprite) => setDeleteSpriteRequest(sprite)}
      />

      <PersonaSpriteDeleteDialog
        deleteSpriteRequest={deleteSpriteRequest}
        deletingSprites={deletingSprites}
        category={category}
        visibleSpriteCount={visibleSprites.length}
        displayExpression={displayExpression}
        onClose={() => setDeleteSpriteRequest(null)}
        onDeleteSingle={(expression) => void handleDeleteSingle(expression)}
        onDeleteAll={() => void handleDeleteAllVisible()}
      />

      <SpriteGenerationDialog
        open={generateOpen}
        onClose={() => setGenerateOpen(false)}
        entityId={personaId}
        entityKind="persona"
        initialSpriteType={category === "full-body" ? "full-body" : "expressions"}
        existingExpressionNames={portraitExpressionNames}
        savedSpriteNames={allSprites.map((sprite) => sprite.expression)}
        defaultAppearance={defaultAppearance}
        defaultAvatarUrl={defaultAvatarUrl}
        imageConnections={imageConnections}
        spriteCapabilities={capabilities}
        onSpritesGenerated={() => {
          void qc.invalidateQueries({ queryKey: spriteKeys.list(personaId, "persona") });
        }}
      />
    </div>
  );
}
