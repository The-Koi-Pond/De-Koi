import type { GenerationParameters } from "./prompt";

export type APIProvider =
  | "openai"
  | "openai_chatgpt"
  | "anthropic"
  | "claude_subscription"
  | "google"
  | "google_ai_plan"
  | "google_vertex"
  | "mistral"
  | "cohere"
  | "openrouter"
  | "nanogpt"
  | "xai"
  | "custom"
  | "image_generation";

export interface ModelCapabilities {
  vision?: boolean;
  tools?: boolean;
  reasoning?: boolean;
  streaming?: boolean;
  embeddings?: boolean;
  jsonMode?: boolean;
  promptCaching?: boolean;
  maxContext?: number | null;
  maxOutput?: number | null;
  [key: string]: unknown;
}

export interface ModelInfo {
  id: string;
  name: string;
  context?: number | null;
  maxOutput?: number | null;
  capabilities?: ModelCapabilities;
  fallback?: boolean;
  [key: string]: unknown;
}

export interface APIConnection {
  id: string;
  name: string;
  provider: APIProvider;
  baseUrl: string;
  apiKey?: string;
  hasApiKey?: boolean | null;
  model: string;
  maxContext: number;
  maxParallelJobs?: number;
  enableCaching?: boolean;
  cachingAtDepth?: number;
  claudeFastMode?: boolean;
  isDefault: boolean;
  useForRandom?: boolean;
  defaultForAgents?: boolean;
  enabled?: boolean;
  folderId?: string | null;
  sortOrder?: number;
  embeddingModel?: string | null;
  embeddingBaseUrl?: string | null;
  embeddingConnectionId?: string | null;
  promptPresetId?: string | null;
  openrouterProvider?: string | null;
  imageGenerationSource?: string | null;
  imageService?: string | null;
  comfyuiWorkflow?: string | null;
  imageEndpointId?: string | null;
  maxTokensOverride?: number | null;
  useOwnSamplingSettings?: boolean;
  defaultParameters?: (Partial<GenerationParameters> & Record<string, unknown>) | null;
  capabilities?: ModelCapabilities | null;
  providerMetadata?: Record<string, unknown> | null;
  capabilitiesStale?: boolean | null;
  imagePath?: string | null;
  imageFilePath?: string | null;
  imageFilename?: string | null;
  imageUpdatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionFolder {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionTestResult {
  success: boolean;
  warning?: boolean;
  message?: string;
  error?: string;
  latencyMs: number;
  modelName?: string | null;
  code?: string;
  details?: unknown;
}
