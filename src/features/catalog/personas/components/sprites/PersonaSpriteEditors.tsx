import { SpriteCleanupEditor, SpriteFrameEditor, type SpriteInfo } from "../../../sprites/index";

interface PersonaSpriteEditorsProps {
  framingSprite: SpriteInfo | null;
  wandCleanupSprite: SpriteInfo | null;
  applyingFrame: boolean;
  applyingWandCleanup: boolean;
  displayExpression: (expression: string) => string;
  onApplyFrame: (dataUrl: string) => Promise<void>;
  onCloseFrame: () => void;
  onApplyWandCleanup: (dataUrl: string) => Promise<void>;
  onCloseWandCleanup: () => void;
}

export function PersonaSpriteEditors({
  framingSprite,
  wandCleanupSprite,
  applyingFrame,
  applyingWandCleanup,
  displayExpression,
  onApplyFrame,
  onCloseFrame,
  onApplyWandCleanup,
  onCloseWandCleanup,
}: PersonaSpriteEditorsProps) {
  return (
    <>
      {framingSprite && (
        <SpriteFrameEditor
          imageUrl={framingSprite.url}
          label={displayExpression(framingSprite.expression)}
          filename={framingSprite.filename}
          applying={applyingFrame}
          onApply={onApplyFrame}
          onClose={onCloseFrame}
        />
      )}

      {wandCleanupSprite && (
        <SpriteCleanupEditor
          imageUrl={wandCleanupSprite.url}
          label={displayExpression(wandCleanupSprite.expression)}
          filename={wandCleanupSprite.filename}
          applying={applyingWandCleanup}
          onApply={onApplyWandCleanup}
          onClose={onCloseWandCleanup}
        />
      )}
    </>
  );
}
