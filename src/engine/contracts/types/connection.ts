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

export interface APIConnection {
  id: string;
  name: string;
  provider: APIProvider;
  baseUrl: string;
  model: string;
  maxContext: number;
  isDefault: boolean;
  imagePath: string | null;
  imageFilePath?: string | null;
  imageFilename?: string | null;
  imageUpdatedAt?: string | null;
  useForRandom: boolean;
  defaultForAgents: boolean;
  enableCaching: boolean;
  cachingAtDepth: number;
  claudeFastMode: boolean;
  embeddingModel: string | null;
  embeddingBaseUrl: string | null;
  embeddingConnectionId: string | null;
  openrouterProvider: string | null;
  imageGenerationSource: string | null;
  comfyuiWorkflow: string | null;
  imageService: string | null;
  imageEndpointId: string | null;
  defaultParameters: Record<string, unknown> | null;
  useOwnSamplingSettings?: boolean;
  promptPresetId: string | null;
  maxTokensOverride: number | null;
  maxParallelJobs: number;
  folderId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionFolder {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  collapsed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ModelCapabilities {
  streaming: boolean;
  toolUse: boolean;
  vision: boolean;
  reasoning: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  maxContext: number;
  provider: APIProvider;
  capabilities: ModelCapabilities;
}

export interface ConnectionTestResult {
  success: boolean;
  warning?: boolean;
  message: string;
  latencyMs: number;
  modelName: string | null;
  code?: string;
  details?: unknown;
}
