import type {
  Automatic1111Defaults,
  ComfyUiDefaults,
  ImageDefaultsService,
  ImageGenerationDefaultsProfile,
  ImagePromptWording,
  NovelAiDefaults,
} from "../types/image-generation-defaults.js";
import { isRecord, readString } from "../../shared/value-readers";

export const IMAGE_DEFAULTS_STORAGE_KEY = "imageGeneration";

export const SD_WEBUI_SAMPLER_OPTIONS = [
  { value: "", label: "Automatic / backend default" },
  { value: "Euler a", label: "Euler a" },
  { value: "Euler", label: "Euler" },
  { value: "DPM++ 2M", label: "DPM++ 2M" },
  { value: "DPM++ 2M Karras", label: "DPM++ 2M Karras" },
  { value: "DPM++ SDE", label: "DPM++ SDE" },
  { value: "DPM++ SDE Karras", label: "DPM++ SDE Karras" },
  { value: "DPM++ 2M SDE", label: "DPM++ 2M SDE" },
  { value: "UniPC", label: "UniPC" },
  { value: "DDIM", label: "DDIM" },
  { value: "LMS", label: "LMS" },
  { value: "Heun", label: "Heun" },
  { value: "DPM2", label: "DPM2" },
  { value: "DPM2 a", label: "DPM2 a" },
] as const;

export const SD_WEBUI_SCHEDULER_OPTIONS = [
  { value: "", label: "Automatic / backend default" },
  { value: "Automatic", label: "Automatic" },
  { value: "Uniform", label: "Uniform" },
  { value: "Karras", label: "Karras" },
  { value: "Exponential", label: "Exponential" },
  { value: "Polyexponential", label: "Polyexponential" },
  { value: "SGM Uniform", label: "SGM Uniform" },
  { value: "KL Optimal", label: "KL Optimal" },
] as const;

export const COMFYUI_SAMPLER_OPTIONS = [
  { value: "", label: "Automatic / backend default" },
  { value: "euler_ancestral", label: "Euler ancestral" },
  { value: "euler", label: "Euler" },
  { value: "dpmpp_2m", label: "DPM++ 2M" },
  { value: "dpmpp_sde", label: "DPM++ SDE" },
  { value: "dpmpp_2m_sde", label: "DPM++ 2M SDE" },
  { value: "ddim", label: "DDIM" },
  { value: "uni_pc", label: "UniPC" },
  { value: "lms", label: "LMS" },
  { value: "heun", label: "Heun" },
] as const;

export const COMFYUI_SCHEDULER_OPTIONS = [
  { value: "", label: "Automatic / backend default" },
  { value: "normal", label: "Normal" },
  { value: "karras", label: "Karras" },
  { value: "exponential", label: "Exponential" },
  { value: "sgm_uniform", label: "SGM Uniform" },
  { value: "simple", label: "Simple" },
  { value: "ddim_uniform", label: "DDIM uniform" },
] as const;

export const NOVELAI_SAMPLER_OPTIONS = [
  { value: "k_euler_ancestral", label: "Euler ancestral" },
  { value: "k_euler", label: "Euler" },
  { value: "k_dpmpp_2m", label: "DPM++ 2M" },
  { value: "k_dpmpp_sde", label: "DPM++ SDE" },
  { value: "ddim", label: "DDIM" },
] as const;

export const NOVELAI_NOISE_SCHEDULE_OPTIONS = [
  { value: "karras", label: "Karras" },
  { value: "native", label: "Native" },
  { value: "exponential", label: "Exponential" },
  { value: "polyexponential", label: "Polyexponential" },
] as const;

export interface NormalizeImageGenerationProfileResult {
  profile: ImageGenerationDefaultsProfile;
  changed: boolean;
}

const MAX_SEED = 4_294_967_295;

function createDefaultAutomatic1111Defaults(): Automatic1111Defaults {
  return {
    promptPrefix: "",
    negativePromptPrefix: "",
    sampler: "Euler a",
    scheduler: "",
    steps: 20,
    cfgScale: 7,
    clipSkip: null,
    restoreFaces: false,
    denoisingStrength: 0.6,
  };
}

function createDefaultComfyUiDefaults(): ComfyUiDefaults {
  return {
    promptPrefix: "",
    negativePromptPrefix: "",
    sampler: "euler_ancestral",
    scheduler: "normal",
    steps: 20,
    cfgScale: 7,
    denoisingStrength: 1,
    clipSkip: null,
    uploadPlaceholderOnMissingReference: false,
  };
}

function createDefaultNovelAiDefaults(): NovelAiDefaults {
  return {
    promptPrefix: "",
    negativePromptPrefix: "",
    sampler: "k_euler_ancestral",
    noiseSchedule: "karras",
    steps: 28,
    promptGuidance: 6,
    promptGuidanceRescale: 0,
    undesiredContentPreset: 0,
    referenceStrength: 0.6,
    referenceFidelity: 1,
  };
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function clampNullableInt(value: unknown, min: number, max: number, fallback: number | null): number | null {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string" && value.trim() === "") return fallback;
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readTrimmedOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readPromptWording(value: unknown): ImagePromptWording | null {
  return value === "tags" || value === "descriptive" ? value : null;
}

function normalizeAutomatic1111Block(raw: unknown): Automatic1111Defaults {
  const defaults = createDefaultAutomatic1111Defaults();
  if (!isRecord(raw)) return defaults;

  return {
    promptPrefix: readString(raw.promptPrefix, defaults.promptPrefix),
    negativePromptPrefix: readString(raw.negativePromptPrefix, defaults.negativePromptPrefix),
    sampler: readString(raw.sampler, defaults.sampler).trim(),
    scheduler: readString(raw.scheduler, defaults.scheduler).trim(),
    steps: clampInt(raw.steps, 1, 150, defaults.steps),
    cfgScale: clampNumber(raw.cfgScale, 0, 30, defaults.cfgScale),
    clipSkip: clampNullableInt(raw.clipSkip, 1, 12, defaults.clipSkip),
    restoreFaces: readBoolean(raw.restoreFaces, defaults.restoreFaces),
    denoisingStrength: clampNumber(raw.denoisingStrength, 0, 1, defaults.denoisingStrength),
  };
}

function normalizeComfyUiBlock(raw: unknown): ComfyUiDefaults {
  const defaults = createDefaultComfyUiDefaults();
  if (!isRecord(raw)) return defaults;

  return {
    promptPrefix: readString(raw.promptPrefix, defaults.promptPrefix),
    negativePromptPrefix: readString(raw.negativePromptPrefix, defaults.negativePromptPrefix),
    sampler: readString(raw.sampler, defaults.sampler).trim(),
    scheduler: readString(raw.scheduler, defaults.scheduler).trim(),
    steps: clampInt(raw.steps, 1, 150, defaults.steps),
    cfgScale: clampNumber(raw.cfgScale, 0, 30, defaults.cfgScale),
    denoisingStrength: clampNumber(raw.denoisingStrength, 0, 1, defaults.denoisingStrength),
    clipSkip: clampNullableInt(raw.clipSkip, 1, 12, defaults.clipSkip),
    uploadPlaceholderOnMissingReference: readBoolean(
      raw.uploadPlaceholderOnMissingReference,
      defaults.uploadPlaceholderOnMissingReference,
    ),
  };
}

function normalizeNovelAiBlock(raw: unknown): NovelAiDefaults {
  const defaults = createDefaultNovelAiDefaults();
  if (!isRecord(raw)) return defaults;

  const sampler = readString(raw.sampler, defaults.sampler).trim();
  const noiseSchedule = readString(raw.noiseSchedule, defaults.noiseSchedule).trim();

  return {
    promptPrefix: readString(raw.promptPrefix, defaults.promptPrefix),
    negativePromptPrefix: readString(raw.negativePromptPrefix, defaults.negativePromptPrefix),
    sampler: sampler || defaults.sampler,
    noiseSchedule: noiseSchedule || defaults.noiseSchedule,
    steps: clampInt(raw.steps, 1, 150, defaults.steps),
    promptGuidance: clampNumber(raw.promptGuidance, 0, 30, defaults.promptGuidance),
    promptGuidanceRescale: clampNumber(raw.promptGuidanceRescale, 0, 1, defaults.promptGuidanceRescale),
    undesiredContentPreset: clampInt(raw.undesiredContentPreset, 0, 4, defaults.undesiredContentPreset),
    referenceStrength: clampNumber(raw.referenceStrength, 0, 1, defaults.referenceStrength),
    referenceFidelity: clampNumber(raw.referenceFidelity, 0, 1, defaults.referenceFidelity),
  };
}

export function imageSourceToDefaultsService(value: unknown): ImageDefaultsService | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "drawthings") return "automatic1111";
  if (normalized === "automatic1111" || normalized === "comfyui" || normalized === "novelai") {
    return normalized;
  }
  return null;
}

export function createDefaultImageGenerationProfile(service: ImageDefaultsService): ImageGenerationDefaultsProfile {
  const base: ImageGenerationDefaultsProfile = {
    version: 1,
    service,
    seed: -1,
    styleProfileId: null,
  };

  if (service === "automatic1111") {
    return { ...base, automatic1111: createDefaultAutomatic1111Defaults() };
  }
  if (service === "comfyui") {
    return { ...base, comfyui: createDefaultComfyUiDefaults() };
  }
  return { ...base, novelai: createDefaultNovelAiDefaults() };
}

export function normalizeImageGenerationProfile(
  rawProfile: unknown,
  service: ImageDefaultsService,
): NormalizeImageGenerationProfileResult {
  if (!isRecord(rawProfile)) {
    return {
      profile: createDefaultImageGenerationProfile(service),
      changed: true,
    };
  }

  const promptWording = readPromptWording(rawProfile.promptWording);
  const base: ImageGenerationDefaultsProfile = {
    version: 1,
    service,
    seed: clampInt(rawProfile.seed, -1, MAX_SEED, -1),
    styleProfileId: readTrimmedOrNull(rawProfile.styleProfileId),
  };

  if (promptWording !== null) {
    base.promptWording = promptWording;
  }

  let profile: ImageGenerationDefaultsProfile;
  if (service === "automatic1111") {
    profile = { ...base, automatic1111: normalizeAutomatic1111Block(rawProfile.automatic1111) };
  } else if (service === "comfyui") {
    profile = { ...base, comfyui: normalizeComfyUiBlock(rawProfile.comfyui) };
  } else {
    profile = { ...base, novelai: normalizeNovelAiBlock(rawProfile.novelai) };
  }

  return {
    profile,
    changed: JSON.stringify(profile) !== JSON.stringify(rawProfile),
  };
}

export function sanitizeImageGenerationProfile(
  profile: unknown,
  service: ImageDefaultsService,
): ImageGenerationDefaultsProfile {
  return normalizeImageGenerationProfile(profile, service).profile;
}

export function connectionImagePromptWording(connection: unknown): ImagePromptWording | null {
  if (!isRecord(connection)) return null;

  let params: unknown = connection.defaultParameters;
  if (typeof params === "string") {
    try {
      params = JSON.parse(params);
    } catch {
      return null;
    }
  }

  if (!isRecord(params)) return null;

  const stored = params[IMAGE_DEFAULTS_STORAGE_KEY];
  if (!isRecord(stored)) return null;

  return readPromptWording(stored.promptWording);
}
