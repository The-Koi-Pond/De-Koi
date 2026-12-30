export interface SpriteAssetInfo {
  expression?: string | null;
  [key: string]: unknown;
}

export type SpriteOwnerType = "character" | "persona";

interface BackgroundAssetInfo {
  filename?: string | null;
  name?: string | null;
  tags?: string[] | null;
  [key: string]: unknown;
}

interface VisualReferenceImageSource {
  image?: string | null;
  url?: string | null;
  base64?: string | null;
  mimeType?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
}

interface NpcAvatarUploadResult {
  avatarPath: string;
  avatarFilePath?: string;
  avatarFilename?: string;
}

export interface VisualAssetGateway {
  listSprites(ownerId: string, ownerType?: SpriteOwnerType): Promise<SpriteAssetInfo[]>;
  listBackgrounds(): Promise<BackgroundAssetInfo[]>;
  resolveReferenceImage?(source: VisualReferenceImageSource): Promise<string | null>;
  uploadNpcAvatar?(chatId: string, name: string, avatar: string): Promise<NpcAvatarUploadResult>;
  uploadBackground?(image: { filename: string; dataUrl: string; mimeType: string }): Promise<unknown>;
  deleteBackground?(filename: string): Promise<unknown>;
}
