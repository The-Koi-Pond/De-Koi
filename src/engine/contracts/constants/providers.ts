import type { APIProvider } from "../types/connection";

interface ProviderDefinition {
  id: APIProvider;
  name: string;
  defaultBaseUrl: string;
  apiKeyHeader?: string;
  supportsStreaming: boolean;
}

export const PROVIDERS: Record<APIProvider, ProviderDefinition> = {
  openai: {
    id: "openai",
    name: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    supportsStreaming: true,
  },
  openai_chatgpt: {
    id: "openai_chatgpt",
    name: "ChatGPT (Codex)",
    defaultBaseUrl: "",
    supportsStreaming: true,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    apiKeyHeader: "x-api-key",
    supportsStreaming: true,
  },
  claude_subscription: {
    id: "claude_subscription",
    name: "Claude (Subscription)",
    defaultBaseUrl: "",
    supportsStreaming: true,
  },
  google: {
    id: "google",
    name: "Google AI Studio",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    apiKeyHeader: "x-goog-api-key",
    supportsStreaming: true,
  },
  google_ai_plan: {
    id: "google_ai_plan",
    name: "Google AI Plan",
    defaultBaseUrl: "",
    supportsStreaming: true,
  },
  google_vertex: {
    id: "google_vertex",
    name: "Google Vertex AI",
    defaultBaseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1",
    supportsStreaming: true,
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    supportsStreaming: true,
  },
  cohere: {
    id: "cohere",
    name: "Cohere",
    defaultBaseUrl: "https://api.cohere.ai/compatibility/v1",
    supportsStreaming: true,
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    supportsStreaming: true,
  },
  nanogpt: {
    id: "nanogpt",
    name: "NanoGPT",
    defaultBaseUrl: "https://nano-gpt.com/api/v1",
    supportsStreaming: true,
  },
  xai: {
    id: "xai",
    name: "xAI (Grok)",
    defaultBaseUrl: "https://api.x.ai/v1",
    supportsStreaming: true,
  },
  custom: {
    id: "custom",
    name: "Custom (OAI-Compatible)",
    defaultBaseUrl: "",
    supportsStreaming: true,
  },
  image_generation: {
    id: "image_generation",
    name: "Image Generation",
    defaultBaseUrl: "https://api.openai.com/v1",
    supportsStreaming: false,
  },
};

export function isTauriRuntimeProvider(provider: APIProvider): boolean {
  return provider in PROVIDERS;
}
