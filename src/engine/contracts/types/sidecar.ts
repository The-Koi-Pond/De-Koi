export const LOCAL_SIDECAR_CONNECTION_ID = "sidecar:local";
export const LOCAL_SIDECAR_MODEL = "local-sidecar";

export type LocalSidecarLogTail = {
  available: boolean;
  path: string | null;
  lines: string[];
  truncated: boolean;
  error?: string;
};
type LocalSidecarStatus =
  | "not_configured"
  | "downloading_runtime"
  | "downloading_model"
  | "downloaded"
  | "stopped"
  | "starting"
  | "ready"
  | "server_error";

export type LocalSidecarQuantization = "q8_0" | "q4_k_m" | "embed_bge_small_q8";
export type LocalSidecarRuntimePreference = "auto" | "nvidia" | "amd" | "intel" | "vulkan" | "cpu" | "system";

const EMBEDDING_MODEL_HINT_PATTERNS = [
  "bge-small",
  "bge-base",
  "bge-large",
  "bge-m3",
  "nomic-embed",
  "mxbai-embed",
  "snowflake-arctic-embed",
  "all-minilm",
  "embedding",
  "-embed-",
  "_embed_",
];

/** Returns true when the configured local sidecar model is an embeddings-only GGUF (not a chat/tracker LLM). */
export function isLocalSidecarEmbeddingModel(
  status: Pick<LocalSidecarStatusResponse, "config" | "modelDisplayName"> | null | undefined,
): boolean {
  if (!status) return false;
  if (status.config.quantization === "embed_bge_small_q8") return true;
  const candidate =
    `${status.config.modelPath ?? ""} ${status.modelDisplayName ?? ""} ${status.config.model ?? ""}`.toLowerCase();
  return EMBEDDING_MODEL_HINT_PATTERNS.some((hint) => candidate.includes(hint));
}

interface LocalSidecarDownloadProgress {
  phase: "runtime" | "model";
  status: "downloading" | "complete" | "error";
  downloaded: number;
  total: number;
  speed: number;
  label: string | null;
  error: string | null;
}

interface LocalSidecarRuntimeInfo {
  installed: boolean;
  build: string | null;
  variant: string | null;
  backend: "llama_cpp" | null;
  source: "bundled" | "system" | null;
  systemPath: string | null;
  serverPath: string | null;
}

interface LocalSidecarModelInfo {
  quantization: LocalSidecarQuantization;
  backend: "llama_cpp";
  label: string;
  filename: string;
  sizeBytes: number;
  ramBytes: number;
  downloadUrl: string;
}

export interface LocalSidecarCustomModelEntry {
  path: string;
  filename: string;
  sizeBytes: number | null;
  quantizationLabel: string | null;
  downloadUrl: string;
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
  id: typeof LOCAL_SIDECAR_CONNECTION_ID;
  status: LocalSidecarStatus;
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
  curatedModels: LocalSidecarModelInfo[];
  download: LocalSidecarDownloadProgress | null;
}

export interface LocalSidecarConfigPatch {
  enabled?: boolean;
  executablePath?: string | null;
  modelPath?: string | null;
  model?: string;
  contextSize?: number;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  gpuLayers?: number;
  runtimePreference?: LocalSidecarRuntimePreference;
}

export interface LocalSidecarTestMessageResult {
  success: boolean;
  response: string;
  messageContent?: string;
  reasoningContent?: string;
  nonce?: string | null;
  nonceVerified: boolean;
  latencyMs: number;
  timings?: unknown;
  usage?: unknown;
  error?: string;
  errorCode?: string;
  details?: unknown;
  failedRuntimeVariant?: string | null;
}
