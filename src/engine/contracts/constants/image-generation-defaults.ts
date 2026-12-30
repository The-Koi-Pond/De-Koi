import type {
  Automatic1111Defaults,
  ComfyUiDefaults,
  ImageDefaultsService,
  ImageGenerationDefaultsProfile,
  ImagePromptWording,
  NovelAiDefaults,
} from "../types/image-generation-defaults";

export const IMAGE_DEFAULTS_STORAGE_KEY = "imageGeneration";

interface SelectOption {
  value: string;
  label: string;
}

export const SD_WEBUI_SAMPLER_OPTIONS: readonly SelectOption[] = [
  { value: "Euler a", label: "Euler a" },
  { value: "Euler", label: "Euler" },
  { value: "DPM++ 2M", label: "DPM++ 2M" },
  { value: "DPM++ 2M SDE", label: "DPM++ 2M SDE" },
  { value: "DPM++ SDE", label: "DPM++ SDE" },
  { value: "DPM++ 2S a", label: "DPM++ 2S a" },
  { value: "DDIM", label: "DDIM" },
  { value: "UniPC", label: "UniPC" },
  { value: "Heun", label: "Heun" },
  { value: "LMS", label: "LMS" },
];

export const SD_WEBUI_SCHEDULER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Automatic" },
  { value: "Karras", label: "Karras" },
  { value: "Exponential", label: "Exponential" },
  { value: "SGM Uniform", label: "SGM Uniform" },
  { value: "Simple", label: "Simple" },
  { value: "Normal", label: "Normal" },
  { value: "Beta", label: "Beta" },
  { value: "Uniform", label: "Uniform" },
  { value: "Polyexponential", label: "Polyexponential" },
];

export const COMFYUI_SAMPLER_OPTIONS: readonly SelectOption[] = [
  { value: "euler_ancestral", label: "Euler Ancestral" },
  { value: "euler", label: "Euler" },
  { value: "heun", label: "Heun" },
  { value: "dpm_2", label: "DPM 2" },
  { value: "dpm_2_ancestral", label: "DPM 2 Ancestral" },
  { value: "lms", label: "LMS" },
  { value: "dpmpp_2s_ancestral", label: "DPM++ 2S Ancestral" },
  { value: "dpmpp_sde", label: "DPM++ SDE" },
  { value: "dpmpp_2m", label: "DPM++ 2M" },
  { value: "dpmpp_2m_sde", label: "DPM++ 2M SDE" },
  { value: "dpmpp_3m_sde", label: "DPM++ 3M SDE" },
  { value: "ddim", label: "DDIM" },
  { value: "uni_pc", label: "UniPC" },
  { value: "uni_pc_bh2", label: "UniPC BH2" },
  { value: "res_multistep", label: "Res Multistep" },
];

export const COMFYUI_SCHEDULER_OPTIONS: readonly SelectOption[] = [
  { value: "normal", label: "Normal" },
  { value: "karras", label: "Karras" },
  { value: "exponential", label: "Exponential" },
  { value: "sgm_uniform", label: "SGM Uniform" },
  { value: "simple", label: "Simple" },
  { value: "ddim_uniform", label: "DDIM Uniform" },
  { value: "beta", label: "Beta" },
  { value: "linear_quadratic", label: "Linear Quadratic" },
  { value: "kl_optimal", label: "KL Optimal" },
];

export const NOVELAI_SAMPLER_OPTIONS: readonly SelectOption[] = [
  { value: "k_euler_ancestral", label: "Euler Ancestral" },
  { value: "k_euler", label: "Euler" },
  { value: "k_dpmpp_2s_ancestral", label: "DPM++ 2S Ancestral" },
  { value: "k_dpmpp_2m_sde", label: "DPM++ 2M SDE" },
  { value: "k_dpmpp_2m", label: "DPM++ 2M" },
  { value: "k_dpmpp_sde", label: "DPM++ SDE" },
  { value: "ddim_v3", label: "DDIM v3" },
];

export const NOVELAI_NOISE_SCHEDULE_OPTIONS: readonly SelectOption[] = [
  { value: "karras", label: "Karras" },
  { value: "exponential", label: "Exponential" },
  { value: "polyexponential", label: "Polyexponential" },
  { value: "native", label: "Native" },
];

interface NormalizeImageGenerationProfileResult {
  profile: ImageGenerationDefaultsProfile;
  changed: boolean;
}

const MAX_SEED = 4_294_967_295;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function readNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed : fallback;
}

function clampFloat(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function normalizeNullableClipSkip(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num)) return null;
  const truncated = Math.trunc(num);
  if (truncated <= 0) return null;
  return Math.max(1, Math.min(12, truncated));
}

function readPromptWording(value: unknown): ImagePromptWording | undefined {
  return value === "tags" || value === "descriptive" ? value : undefined;
}

function defaultAutomatic1111(): Automatic1111Defaults {
  return {
    promptPrefix: "",
    negativePromptPrefix: "",
    steps: 20,
    cfgScale: 7,
    sampler: "Euler a",
    scheduler: "",
    restoreFaces: false,
    denoisingStrength: 0.55,
    clipSkip: null,
  };
}

function defaultComfyUi(): ComfyUiDefaults {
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

function defaultNovelAi(): NovelAiDefaults {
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

export function imageSourceToDefaultsService(source: string | null | undefined): ImageDefaultsService | null {
  const normalized = typeof source === "string" ? source.trim().toLowerCase() : "";
  if (normalized === "automatic1111" || normalized === "drawthings") return "automatic1111";
  if (normalized === "comfyui") return "comfyui";
  if (normalized === "novelai") return "novelai";
  return null;
}

export function createDefaultImageGenerationProfile(service: ImageDefaultsService): ImageGenerationDefaultsProfile {
  if (service === "automatic1111") {
    return {
      service,
      seed: -1,
      styleProfileId: null,
      automatic1111: defaultAutomatic1111(),
    };
  }
  if (service === "comfyui") {
    return {
      service,
      seed: -1,
      styleProfileId: null,
      comfyui: defaultComfyUi(),
    };
  }
  return {
    service,
    seed: -1,
    styleProfileId: null,
    novelai: defaultNovelAi(),
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const recordA = a as Record<string, unknown>;
    const recordB = b as Record<string, unknown>;
    const keysA = Object.keys(recordA);
    const keysB = Object.keys(recordB);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) => Object.prototype.hasOwnProperty.call(recordB, key) && deepEqual(recordA[key], recordB[key]),
    );
  }
  return false;
}

export function normalizeImageGenerationProfile(
  raw: unknown,
  service: ImageDefaultsService,
): NormalizeImageGenerationProfileResult {
  const input = isPlainRecord(raw) ? raw : {};
  const seed = clampInt(input.seed, -1, -1, MAX_SEED);
  const rawStyleId = typeof input.styleProfileId === "string" ? input.styleProfileId.trim() : "";
  const styleProfileId = rawStyleId ? rawStyleId : null;
  const promptWording = readPromptWording(input.promptWording);

  const profile: ImageGenerationDefaultsProfile = {
    service,
    seed,
    styleProfileId,
    ...(promptWording ? { promptWording } : {}),
  };

  if (service === "automatic1111") {
    const base = defaultAutomatic1111();
    const cfg = isPlainRecord(input.automatic1111) ? input.automatic1111 : {};
    profile.automatic1111 = {
      promptPrefix: readTrimmedString(cfg.promptPrefix, base.promptPrefix),
      negativePromptPrefix: readTrimmedString(cfg.negativePromptPrefix, base.negativePromptPrefix),
      steps: clampInt(cfg.steps, base.steps, 1, 150),
      cfgScale: clampFloat(cfg.cfgScale, base.cfgScale, 0, 30),
      sampler: readNonEmptyString(cfg.sampler, base.sampler),
      scheduler: readTrimmedString(cfg.scheduler, base.scheduler),
      restoreFaces: typeof cfg.restoreFaces === "boolean" ? cfg.restoreFaces : base.restoreFaces,
      denoisingStrength: clampFloat(cfg.denoisingStrength, base.denoisingStrength, 0, 1),
      clipSkip: normalizeNullableClipSkip(cfg.clipSkip),
    };
  } else if (service === "comfyui") {
    const base = defaultComfyUi();
    const cfg = isPlainRecord(input.comfyui) ? input.comfyui : {};
    profile.comfyui = {
      promptPrefix: readTrimmedString(cfg.promptPrefix, base.promptPrefix),
      negativePromptPrefix: readTrimmedString(cfg.negativePromptPrefix, base.negativePromptPrefix),
      sampler: readNonEmptyString(cfg.sampler, base.sampler),
      scheduler: readNonEmptyString(cfg.scheduler, base.scheduler),
      steps: clampInt(cfg.steps, base.steps, 1, 150),
      cfgScale: clampFloat(cfg.cfgScale, base.cfgScale, 0, 30),
      denoisingStrength: clampFloat(cfg.denoisingStrength, base.denoisingStrength, 0, 1),
      clipSkip: normalizeNullableClipSkip(cfg.clipSkip),
      uploadPlaceholderOnMissingReference:
        typeof cfg.uploadPlaceholderOnMissingReference === "boolean"
          ? cfg.uploadPlaceholderOnMissingReference
          : base.uploadPlaceholderOnMissingReference,
    };
  } else {
    const base = defaultNovelAi();
    const cfg = isPlainRecord(input.novelai) ? input.novelai : {};
    profile.novelai = {
      promptPrefix: readTrimmedString(cfg.promptPrefix, base.promptPrefix),
      negativePromptPrefix: readTrimmedString(cfg.negativePromptPrefix, base.negativePromptPrefix),
      sampler: readNonEmptyString(cfg.sampler, base.sampler),
      noiseSchedule: readTrimmedString(cfg.noiseSchedule, base.noiseSchedule),
      steps: clampInt(cfg.steps, base.steps, 1, 150),
      promptGuidance: clampFloat(cfg.promptGuidance, base.promptGuidance, 0, 30),
      promptGuidanceRescale: clampFloat(cfg.promptGuidanceRescale, base.promptGuidanceRescale, 0, 1),
      undesiredContentPreset: clampInt(cfg.undesiredContentPreset, base.undesiredContentPreset, 0, 4),
      referenceStrength: clampFloat(cfg.referenceStrength, base.referenceStrength, 0, 1),
      referenceFidelity: clampFloat(cfg.referenceFidelity, base.referenceFidelity, 0, 1),
    };
  }

  return {
    profile,
    changed: !deepEqual(raw, profile),
  };
}

export function sanitizeImageGenerationProfile(
  raw: unknown,
  service: ImageDefaultsService,
): ImageGenerationDefaultsProfile {
  return normalizeImageGenerationProfile(raw, service).profile;
}

export function connectionImagePromptWording(
  connection: { defaultParameters?: unknown } | null | undefined,
): ImagePromptWording | null {
  if (!connection) return null;
  let params = connection.defaultParameters;
  if (typeof params === "string") {
    try {
      params = JSON.parse(params);
    } catch {
      return null;
    }
  }
  if (!isPlainRecord(params)) return null;
  const stored = params[IMAGE_DEFAULTS_STORAGE_KEY];
  if (!isPlainRecord(stored)) return null;
  return readPromptWording(stored.promptWording) ?? null;
}
