export const LOCAL_SIDECAR_CONNECTION_ID = "sidecar:local";
export const LOCAL_SIDECAR_MODEL = "local-sidecar";

export interface LocalSidecarLogTail {
  available: boolean;
  path: string | null;
  lines: string[];
  truncated: boolean;
  error?: string;
}

export type LocalSidecarQuantization = "q8_0" | "q4_k_m" | "embed_bge_small_q8";

export type LocalSidecarRuntimePreference = "auto" | "nvidia" | "amd" | "intel" | "vulkan" | "cpu" | "system";

export interface LocalSidecarCustomModelEntry {
  path: string;
  filename: string;
  sizeBytes?: number | null;
  downloadUrl: string;
}

interface LocalSidecarCuratedModel {
  quantization: LocalSidecarQuantization;
  backend?: string;
  label: string;
  filename: string;
  sizeBytes: number;
  ramBytes: number;
  downloadUrl: string;
}

interface LocalSidecarDownloadProgress {
  phase: string;
  status: string;
  downloaded: number;
  total: number;
  speed: number;
  label?: string | null;
  error?: string | null;
}

interface LocalSidecarRuntimeInfo {
  installed: boolean;
  build: string | null;
  variant: string | null;
  backend?: string | null;
  source: string | null;
  systemPath: string | null;
  serverPath: string | null;
}

interface LocalSidecarConfig {
  enabled: boolean;
  executablePath: string | null;
  modelPath: string | null;
  model: string;
  contextSize: number;
  maxTokens: number;
  temperature: number;
  topP: number;
  topK: number;
  gpuLayers: number;
  quantization: LocalSidecarQuantization | null;
  customModelRepo: string | null;
  runtimePreference: LocalSidecarRuntimePreference;
}

export interface LocalSidecarStatusResponse {
  id: string;
  status: string;
  configured: boolean;
  enabled: boolean;
  config: LocalSidecarConfig;
  ready: boolean;
  baseUrl: string | null;
  logPath: string | null;
  startupError: string | null;
  modelDownloaded: boolean;
  modelDisplayName: string | null;
  modelSize: number | null;
  runtime: LocalSidecarRuntimeInfo;
  platform: string;
  arch: string;
  curatedModels: LocalSidecarCuratedModel[];
  download: LocalSidecarDownloadProgress | null;
}

export type LocalSidecarConfigPatch = Partial<LocalSidecarConfig>;

export interface LocalSidecarTestMessageResult {
  success: boolean;
  response: string;
  messageContent?: string;
  reasoningContent?: string;
  nonce?: string | null;
  nonceVerified?: boolean;
  latencyMs: number;
  usage?: unknown;
  timings?: unknown;
  error?: string | null;
  errorCode?: string | null;
  details?: unknown;
  failedRuntimeVariant?: string | null;
}

export function isLocalSidecarEmbeddingModel(
  status: Pick<LocalSidecarStatusResponse, "config" | "modelDisplayName"> | null | undefined,
): boolean {
  if (!status) return false;
  if (status.config?.quantization === "embed_bge_small_q8") return true;
  const candidates = [status.config?.modelPath, status.modelDisplayName, status.config?.model];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const filename = candidate.replace(/\\/g, "/").split("/").pop() ?? candidate;
    const lower = filename.toLowerCase();
    if (lower.includes("embed") || lower.includes("bge-") || lower.includes("gte-") || lower.includes("e5-")) {
      return true;
    }
  }
  return false;
}
