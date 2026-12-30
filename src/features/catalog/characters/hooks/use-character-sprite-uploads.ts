import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUploadSprite, useUploadSprites, type SpriteUploadItem } from "../../sprites/index";
import { normalizeSpriteExpressionForCategory, type SpriteCategory } from "../lib/character-sprites-model";

const SPRITE_IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|avif)$/i;
const FOLDER_UPLOAD_BATCH_SIZE = 12;

function stripFileExtension(filename: string): string {
  return filename.replace(/\.[^.]+$/, "");
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error(`Couldn't read ${file.name}.`));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Couldn't read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export function useCharacterSpriteUploads({
  characterId,
  category,
  newExpression,
  setNewExpression,
}: {
  characterId: string;
  category: SpriteCategory;
  newExpression: string;
  setNewExpression: (value: string) => void;
}) {
  const uploadSprite = useUploadSprite();
  const uploadSprites = useUploadSprites();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const pendingExpressionRef = useRef("");
  const [uploading, setUploading] = useState(false);
  const [folderProgress, setFolderProgress] = useState<{ done: number; total: number } | null>(null);

  const startUpload = useCallback((expression: string) => {
    pendingExpressionRef.current = expression;
    fileInputRef.current?.click();
  }, []);

  const handleUpload = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;

      const rawExpression = pendingExpressionRef.current || newExpression || stripFileExtension(file.name);
      const expression = normalizeSpriteExpressionForCategory(rawExpression, category);
      pendingExpressionRef.current = "";
      if (!expression) {
        toast.error("Enter a sprite name before uploading.");
        return;
      }

      setUploading(true);
      const reader = new FileReader();
      reader.onload = async () => {
        const image = typeof reader.result === "string" ? reader.result : null;
        if (!image) {
          setUploading(false);
          toast.error("Couldn't read that image file. Try another image.");
          return;
        }
        try {
          await uploadSprite.mutateAsync({ characterId, expression, image });
          setNewExpression("");
        } catch (error) {
          toast.error(toUserMessage(error, { fallback: "Couldn't upload sprite. Try again." }));
        } finally {
          setUploading(false);
        }
      };
      reader.onerror = () => {
        setUploading(false);
        toast.error("Couldn't read that image file. Try another image.");
      };
      reader.readAsDataURL(file);
    },
    [category, characterId, newExpression, setNewExpression, uploadSprite],
  );

  const handleFolderUpload = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const selectedFiles = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (selectedFiles.length === 0) return;

      const imageFiles = selectedFiles.filter((file) => SPRITE_IMAGE_EXTENSION_PATTERN.test(file.name));
      if (imageFiles.length === 0) {
        toast.error("No supported image files found in that folder.");
        return;
      }

      setFolderProgress({ done: 0, total: imageFiles.length });
      let importedCount = 0;
      let failedCount = 0;

      try {
        for (let offset = 0; offset < imageFiles.length; offset += FOLDER_UPLOAD_BATCH_SIZE) {
          const chunk = imageFiles.slice(offset, offset + FOLDER_UPLOAD_BATCH_SIZE);
          const sprites: SpriteUploadItem[] = [];

          for (const file of chunk) {
            const expression = normalizeSpriteExpressionForCategory(stripFileExtension(file.name), category);
            if (!expression) {
              failedCount += 1;
              continue;
            }
            try {
              const image = await readFileAsDataUrl(file);
              sprites.push({ expression, image });
            } catch {
              failedCount += 1;
            }
          }

          if (sprites.length > 0) {
            try {
              const result = await uploadSprites.mutateAsync({ characterId, sprites });
              importedCount += result.imported;
              failedCount += result.failed.length;
            } catch {
              failedCount += sprites.length;
            }
          }

          setFolderProgress({
            done: Math.min(offset + chunk.length, imageFiles.length),
            total: imageFiles.length,
          });
        }

        if (importedCount > 0 && failedCount === 0) {
          toast.success(`Uploaded ${importedCount} sprite${importedCount === 1 ? "" : "s"}.`);
        } else if (importedCount > 0 && failedCount > 0) {
          toast.warning(
            `Uploaded ${importedCount} sprite${importedCount === 1 ? "" : "s"}; ${failedCount} couldn't be uploaded.`,
          );
        } else {
          toast.error("Couldn't upload the sprites from that folder. Try again.");
        }
      } finally {
        setFolderProgress(null);
      }
    },
    [category, characterId, uploadSprites],
  );

  return {
    fileInputRef,
    folderInputRef,
    folderProgress,
    handleFolderUpload,
    handleUpload,
    startUpload,
    uploadSprite,
    uploading,
  };
}
