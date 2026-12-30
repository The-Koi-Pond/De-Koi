export type TrackerCardColorMode = "default" | "chat" | "custom";

export type TrackerCardPortraitStageBackground = "ambient" | "spotlight" | "soft" | "plain";

export interface TrackerCardColorConfig {
  mode?: TrackerCardColorMode;
  displayEnabled?: boolean;
  nameColor?: string;
  nameColorOpacity?: number;
  accentEnabled?: boolean;
  dialogueColor?: string;
  dialogueColorOpacity?: number;
  surfaceEnabled?: boolean;
  boxColor?: string;
  boxColorOpacity?: number;
  /** Legacy tint slider preserved for migration into boxColorOpacity. */
  tintIntensity?: number;
  materialBrightness?: number;
  glowIntensity?: number;
  contrastIntensity?: number;
  portraitStageBackground?: TrackerCardPortraitStageBackground;
  portraitFocusX?: number;
  portraitFocusY?: number;
  portraitZoom?: number;
}

export interface PersonaAvatarCrop {
  srcX: number;
  srcY: number;
  srcWidth: number;
  srcHeight: number;
}

export interface LegacyPersonaAvatarCrop {
  zoom: number;
  offsetX: number;
  offsetY: number;
  fullImage?: boolean;
}

export type PersonaAvatarCropValue = PersonaAvatarCrop | LegacyPersonaAvatarCrop;

export interface AltDescription {
  id: string;
  label: string;
  content: string;
  active: boolean;
}

export interface PersonaStatBar {
  name: string;
  value: number;
  max: number;
  color: string;
}

export interface RPGStatsConfig {
  enabled: boolean;
  attributes: Array<{ name: string; value: number }>;
  hp: { value: number; max: number };
}

export interface PersonaStatsConfig {
  enabled: boolean;
  bars: PersonaStatBar[];
  rpgStats?: RPGStatsConfig;
}

export interface Persona {
  id: string;
  name: string;
  comment?: string | null;
  description: string;
  personality?: string;
  scenario?: string;
  backstory?: string;
  appearance?: string;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: PersonaAvatarCropValue | string | null;
  isActive?: boolean;
  nameColor?: string | null;
  dialogueColor?: string | null;
  boxColor?: string | null;
  trackerCardColors?: TrackerCardColorConfig | string | null;
  personaStats?: PersonaStatsConfig | string | null;
  altDescriptions?: AltDescription[] | string | null;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}
