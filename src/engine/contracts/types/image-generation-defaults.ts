export type ImageDefaultsService = "automatic1111" | "comfyui" | "novelai";

export type ImagePromptWording = "tags" | "descriptive";

export interface Automatic1111Defaults {
  steps: number;
  cfgScale: number;
  sampler: string;
  scheduler: string;
  clipSkip: number | null;
  denoisingStrength: number;
  restoreFaces: boolean;
  promptPrefix: string;
  negativePromptPrefix: string;
}

export interface ComfyUiDefaults {
  steps: number;
  cfgScale: number;
  sampler: string;
  scheduler: string;
  clipSkip: number | null;
  denoisingStrength: number;
  promptPrefix: string;
  negativePromptPrefix: string;
  uploadPlaceholderOnMissingReference: boolean;
}

export interface NovelAiDefaults {
  steps: number;
  promptGuidance: number;
  promptGuidanceRescale: number;
  sampler: string;
  noiseSchedule: string;
  undesiredContentPreset: number;
  referenceStrength: number;
  referenceFidelity: number;
  promptPrefix: string;
  negativePromptPrefix: string;
}

export interface ImageGenerationDefaultsProfile {
  service: ImageDefaultsService;
  seed: number;
  styleProfileId: string | null;
  promptWording?: ImagePromptWording;
  automatic1111?: Automatic1111Defaults;
  comfyui?: ComfyUiDefaults;
  novelai?: NovelAiDefaults;
}
