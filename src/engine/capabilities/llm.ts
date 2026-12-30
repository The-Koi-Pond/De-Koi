export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  images?: string[];
  tool_call_id?: string;
  tool_calls?: unknown[];
  providerMetadata?: unknown;
  contextKind?: string;
  contextPriority?: number;
  displayName?: string;
  contextSegments?: Array<{
    role?: "system" | "user" | "assistant" | "tool";
    content: string;
    images?: string[];
    contextKind?: string;
    contextPriority?: number;
    displayName?: string;
  }>;
}

export interface LlmToolDefinition {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface LlmRequest {
  connectionId?: string | null;
  provider?: string | null;
  model?: string | null;
  messages: LlmMessage[];
  parameters?: Record<string, unknown>;
  tools?: LlmToolDefinition[];
  reportRestarts?: boolean;
  parametersResolved?: boolean;
}

export interface LlmCompletion {
  content: string;
  toolCalls?: unknown[];
  finishReason?: string | null;
  usage?: unknown;
  providerMetadata?: unknown;
}

export interface LlmEmbeddingRequest {
  texts: string[];
  connectionId?: string | null;
  model?: string | null;
}

export interface LlmChunk {
  type:
    | "start"
    | "token"
    | "thinking"
    | "thinking_progress"
    | "tool_call"
    | "usage"
    | "provider_metadata"
    | "text_reset"
    | "done"
    | "error";
  text?: string;
  data?: unknown;
  finishReason?: string | null;
  providerMetadata?: Record<string, unknown>;
}

export interface LlmCompleteOptions {
  cancelOnAbort?: boolean;
}

export interface LlmGateway {
  complete(request: LlmRequest, signal?: AbortSignal, options?: LlmCompleteOptions): Promise<string>;
  completeRich?(request: LlmRequest, signal?: AbortSignal, options?: LlmCompleteOptions): Promise<LlmCompletion>;
  stream(request: LlmRequest, signal?: AbortSignal): AsyncIterable<LlmChunk>;
  listModels(connectionId?: string | null): Promise<unknown>;
  embed?(request: LlmEmbeddingRequest): Promise<number[][] | null>;
}
