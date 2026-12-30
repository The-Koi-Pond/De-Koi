import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { downloadPayloadFromApiValue, triggerDownload } from "../../../../shared/api/download-payload";
import { showAlertDialog, showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { getErrorMessage, toUserMessage } from "../../../../shared/lib/error-message";
import { downloadBlob, loadUrlBlob } from "../../../../shared/lib/url-blob";
import {
  restoreSpritePointAskingFirst,
  SpriteGenerationDialog,
  spriteKeys,
  useCleanupSavedSprites,
  useDeleteSprite,
  useExportSpritesArchive,
  useRestoreSpriteCleanupPoint,
  useSpriteCapabilities,
  useSprites,
  type SpriteInfo,
} from "../../sprites/index";
import { useCharacterSpriteUploads } from "../hooks/use-character-sprite-uploads";
import {
  DEFAULT_EXPRESSIONS,
  displaySpriteExpressionForCategory,
  type CharacterSpriteImageConnection,
  type SpriteCategory,
} from "../lib/character-sprites-model";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterSpriteDeleteDialog } from "./CharacterSpriteDeleteDialog";
import { CharacterSpriteEditors } from "./CharacterSpriteEditors";
import { CharacterSpriteGrid } from "./CharacterSpriteGrid";
import { CharacterSpriteInfoCard } from "./CharacterSpriteInfoCard";
import { CharacterSpriteUploadPanel } from "./CharacterSpriteUploadPanel";

const FULL_BODY_PREFIX_RE = /^full_/i;

interface CharacterSpritesTabProps {
  characterId: string | null | undefined;
  defaultAppearance?: string;
  defaultAvatarUrl?: string | null;
  imageConnections: CharacterSpriteImageConnection[];
}

export function CharacterSpritesTab({
  characterId,
  defaultAppearance,
  defaultAvatarUrl,
  imageConnections,
}: CharacterSpritesTabProps) {
  const qc = useQueryClient();
  const normalizedId = characterId?.trim() || "";

  const [category, setCategory] = useState<SpriteCategory>("expressions");
  const [newExpression, setNewExpression] = useState("");
  const [savedCleanupStrength, setSavedCleanupStrength] = useState(35);
  const [lastCleanupRestorePointId, setLastCleanupRestorePointId] = useState<string | null>(null);
  const [lastEditedSprite, setLastEditedSprite] = useState<string | null>(null);
  const [deleteSpriteRequest, setDeleteSpriteRequest] = useState<SpriteInfo | null>(null);
  const [deletingSprites, setDeletingSprites] = useState<"single" | "all" | null>(null);
  const [framingSprite, setFramingSprite] = useState<SpriteInfo | null>(null);
  const [applyingFrame, setApplyingFrame] = useState(false);
  const [wandCleanupSprite, setWandCleanupSprite] = useState<SpriteInfo | null>(null);
  const [applyingWandCleanup, setApplyingWandCleanup] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);

  const { data: allSprites = [], isLoading } = useSprites(normalizedId || null);
  const { data: capabilities } = useSpriteCapabilities();
  const deleteSprite = useDeleteSprite();
  const exportSpritesArchive = useExportSpritesArchive();
  const cleanupSavedSprites = useCleanupSavedSprites();
  const restoreSpriteCleanupPoint = useRestoreSpriteCleanupPoint();

  const {
    fileInputRef,
    folderInputRef,
    folderProgress,
    handleFolderUpload,
    handleUpload,
    startUpload,
    uploadSprite,
    uploading,
  } = useCharacterSpriteUploads({
    characterId: normalizedId,
    category,
    newExpression,
    setNewExpression,
  });

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
  }, [folderInputRef]);

  useEffect(() => {
    setFramingSprite(null);
    setWandCleanupSprite(null);
    setDeleteSpriteRequest(null);
    setLastCleanupRestorePointId(null);
    setLastEditedSprite(null);
  }, [normalizedId]);

  const displayExpression = useCallback(
    (expression: string) => displaySpriteExpressionForCategory(expression, category),
    [category],
  );

  const portraitExpressionNames = useMemo(
    () =>
      allSprites.filter((sprite) => !FULL_BODY_PREFIX_RE.test(sprite.expression)).map((sprite) => sprite.expression),
    [allSprites],
  );

  const visibleSprites = useMemo(
    () =>
      allSprites.filter((sprite) =>
        category === "full-body"
          ? FULL_BODY_PREFIX_RE.test(sprite.expression)
          : !FULL_BODY_PREFIX_RE.test(sprite.expression),
      ),
    [allSprites, category],
  );

  const suggestedExpressions = useMemo(() => {
    const existing = new Set(visibleSprites.map((sprite) => displayExpression(sprite.expression).toLowerCase()));
    return DEFAULT_EXPRESSIONS.filter((expression) => !existing.has(expression.toLowerCase()));
  }, [displayExpression, visibleSprites]);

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

  const handleDeleteSingle = async (expression: string) => {
    if (!normalizedId) return;
    setDeletingSprites("single");
    try {
      await deleteSprite.mutateAsync({
        characterId: normalizedId,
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
    if (!normalizedId || visibleSprites.length === 0) return;
    setDeletingSprites("all");
    let deletedCount = 0;
    let failedCount = 0;
    const targets = [...visibleSprites];

    try {
      for (const sprite of targets) {
        try {
          await deleteSprite.mutateAsync({
            characterId: normalizedId,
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
    if (!normalizedId) return;
    try {
      const result = await exportSpritesArchive.mutateAsync({
        characterId: normalizedId,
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
    if (!normalizedId || visibleSprites.length === 0 || cleanupSavedSprites.isPending) return;
    const modeLabel = category === "full-body" ? "full-body" : "expression";
    const confirmed = await showConfirmDialog({
      title: "Clean Backgrounds",
      message: `Clean backgrounds on ${visibleSprites.length} ${modeLabel} sprite${visibleSprites.length === 1 ? "" : "s"} at strength ${savedCleanupStrength}? A restore point will be saved so you can undo.`,
      confirmLabel: "Clean Backgrounds",
    });
    if (!confirmed) return;

    try {
      const result = await cleanupSavedSprites.mutateAsync({
        characterId: normalizedId,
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
    if (!normalizedId || !lastCleanupRestorePointId || restoreSpriteCleanupPoint.isPending) return;
    try {
      const result = await restoreSpritePointAskingFirst(
        (overwriteChanged) =>
          restoreSpriteCleanupPoint.mutateAsync({
            characterId: normalizedId,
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
    if (!normalizedId || !framingSprite) return;
    setApplyingFrame(true);
    try {
      const result = await uploadSprite.mutateAsync({
        characterId: normalizedId,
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
    if (!normalizedId || !wandCleanupSprite) return;
    setApplyingWandCleanup(true);
    try {
      const result = await uploadSprite.mutateAsync({
        characterId: normalizedId,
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
      <CharacterEditorSectionHeader
        title="Sprites"
        subtitle="Upload, generate, frame, and clean up expression portraits and full-body poses."
      />

      {!normalizedId ? (
        <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">
          Save this character before uploading or generating sprites.
        </p>
      ) : (
        <>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
          <input
            ref={folderInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => void handleFolderUpload(event)}
          />

          <CharacterSpriteUploadPanel
            category={category}
            onCategoryChange={setCategory}
            newExpression={newExpression}
            onNewExpressionChange={setNewExpression}
            uploading={uploading || uploadSprite.isPending}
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
            onTriggerSingleUpload={() => startUpload(newExpression)}
            onQuickAdd={(expression) => {
              setNewExpression(expression);
              startUpload(expression);
            }}
          />

          <CharacterSpriteEditors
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

          <CharacterSpriteGrid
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
            onReplace={(sprite) => startUpload(sprite.expression)}
            onRequestDelete={(sprite) => setDeleteSpriteRequest(sprite)}
          />

          <CharacterSpriteInfoCard />

          <CharacterSpriteDeleteDialog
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
            entityId={normalizedId}
            initialSpriteType={category === "full-body" ? "full-body" : "expressions"}
            existingExpressionNames={portraitExpressionNames}
            savedSpriteNames={allSprites.map((sprite) => sprite.expression)}
            defaultAppearance={defaultAppearance}
            defaultAvatarUrl={defaultAvatarUrl}
            imageConnections={imageConnections}
            spriteCapabilities={capabilities}
            onSpritesGenerated={() => {
              void qc.invalidateQueries({ queryKey: spriteKeys.list(normalizedId, "character") });
            }}
          />
        </>
      )}
    </div>
  );
}
