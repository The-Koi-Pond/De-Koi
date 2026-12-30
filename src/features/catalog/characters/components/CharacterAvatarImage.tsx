import { AvatarImage, type AvatarImageSizeHint } from "../../../../shared/components/ui/AvatarImage";

interface CharacterAvatarImageProps {
  src?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  alt: string;
  crop?: unknown;
  className?: string;
  thumbnailSize?: AvatarImageSizeHint;
  upgradeToFullResolution?: boolean;
  onError?: () => void;
}

export function CharacterAvatarImage({
  src,
  avatarFilePath,
  avatarFilename,
  alt,
  crop,
  className,
  thumbnailSize,
  upgradeToFullResolution,
  onError,
}: CharacterAvatarImageProps) {
  return (
    <AvatarImage
      src={src}
      avatarFilePath={avatarFilePath}
      avatarFilename={avatarFilename}
      alt={alt}
      crop={crop}
      className={className}
      thumbnailSize={thumbnailSize}
      upgradeToFullResolution={upgradeToFullResolution}
      onError={onError}
    />
  );
}
