import type { APIProvider } from "../types/connection.js";

export interface ProviderDefinition {
  id: APIProvider;
  name: string;
  defaultBaseUrl: string;
  modelsEndpoint: string;
  supportsStreaming: boolean;
  usesAuthHeader: boolean;
  apiKeyHeader: string | null;
}

export const PROVIDERS: Record<APIProvider, ProviderDefinition> = {
  openai: {
    id: "openai",
    name: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  openai_chatgpt: {
    id: "openai_chatgpt",
    name: "OpenAI (ChatGPT Subscription)",
    defaultBaseUrl: "",
    modelsEndpoint: "",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: null,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: "x-api-key",
  },
  claude_subscription: {
    id: "claude_subscription",
    name: "Claude (Subscription)",
    defaultBaseUrl: "",
    modelsEndpoint: "",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: null,
  },
  google: {
    id: "google",
    name: "Google Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: "x-goog-api-key",
  },
  google_ai_plan: {
    id: "google_ai_plan",
    name: "Google AI Ultra Plan",
    defaultBaseUrl: "",
    modelsEndpoint: "",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: null,
  },
  google_vertex: {
    id: "google_vertex",
    name: "Google Vertex AI",
    defaultBaseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1",
    modelsEndpoint: "/publishers/google/models",
    supportsStreaming: true,
    usesAuthHeader: false,
    apiKeyHeader: null,
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  cohere: {
    id: "cohere",
    name: "Cohere",
    defaultBaseUrl: "https://api.cohere.ai/compatibility/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  nanogpt: {
    id: "nanogpt",
    name: "NanoGPT",
    defaultBaseUrl: "https://nano-gpt.com/api/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  xai: {
    id: "xai",
    name: "xAI / Grok",
    defaultBaseUrl: "https://api.x.ai/v1",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  custom: {
    id: "custom",
    name: "Custom (OAI-Compatible)",
    defaultBaseUrl: "",
    modelsEndpoint: "/models",
    supportsStreaming: true,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
  image_generation: {
    id: "image_generation",
    name: "Image Generation",
    defaultBaseUrl: "",
    modelsEndpoint: "",
    supportsStreaming: false,
    usesAuthHeader: true,
    apiKeyHeader: null,
  },
};

export function isTauriRuntimeProvider(provider: APIProvider): boolean {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, provider);
}
