import type { CSSProperties } from "react";
import { AvatarImage, type AvatarImageSizeHint } from "../../../../shared/components/ui/AvatarImage";

type PersonaAvatarImageSource = {
  name?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
};

export interface PersonaAvatarImageProps {
  persona: PersonaAvatarImageSource;
  alt?: string;
  className?: string;
  draggable?: boolean;
  style?: CSSProperties;
  thumbnailSize?: AvatarImageSizeHint;
}

export function PersonaAvatarImage({
  persona,
  alt,
  className,
  draggable = false,
  style,
  thumbnailSize,
}: PersonaAvatarImageProps) {
  return (
    <AvatarImage
      src={persona.avatarPath}
      avatarFilePath={persona.avatarFilePath}
      avatarFilename={persona.avatarFilename}
      alt={alt ?? persona.name ?? ""}
      crop={persona.avatarCrop}
      className={className}
      draggable={draggable}
      imageStyle={style}
      thumbnailSize={thumbnailSize}
    />
  );
}
