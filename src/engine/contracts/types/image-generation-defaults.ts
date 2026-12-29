export type ImageDefaultsService = "automatic1111" | "comfyui" | "novelai";

export type ImagePromptWording = "tags" | "descriptive";

export interface Automatic1111Defaults {
  promptPrefix: string;
  negativePromptPrefix: string;
  sampler: string;
  scheduler: string;
  steps: number;
  cfgScale: number;
  clipSkip: number | null;
  restoreFaces: boolean;
  denoisingStrength: number;
}

export interface ComfyUiDefaults {
  promptPrefix: string;
  negativePromptPrefix: string;
  sampler: string;
  scheduler: string;
  steps: number;
  cfgScale: number;
  denoisingStrength: number;
  clipSkip: number | null;
  uploadPlaceholderOnMissingReference: boolean;
}

export interface NovelAiDefaults {
  promptPrefix: string;
  negativePromptPrefix: string;
  sampler: string;
  noiseSchedule: string;
  steps: number;
  promptGuidance: number;
  promptGuidanceRescale: number;
  undesiredContentPreset: number;
  referenceStrength: number;
  referenceFidelity: number;
}

export interface ImageGenerationDefaultsProfile {
  version: 1;
  service: ImageDefaultsService;
  seed: number;
  styleProfileId: string | null;
  promptWording?: ImagePromptWording;
  automatic1111?: Automatic1111Defaults;
  comfyui?: ComfyUiDefaults;
  novelai?: NovelAiDefaults;
}
