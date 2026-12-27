export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  images?: string[];
  tool_call_id?: string;
  tool_calls?: unknown;
  providerMetadata?: unknown;
  /** Stable owner-provided classification used by the context-window packer. */
  contextKind?: string;
  /** Optional numeric refinement within a context kind; larger values are retained first. */
  contextPriority?: number;
  /** Human-readable section name used only in fit diagnostics and prompt previews. */
  displayName?: string;
  /** Classified logical sections retained through provider role normalization. */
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
  /** Ask the stream to send `text_reset` when the provider starts the reply over, instead of failing. */
  reportRestarts?: boolean;
  /**
   * `parameters` already hold the connection's inherited settings (built by `llmParameters`), so the gateway adds
   * none. Left out, the gateway fills absent sampling and reasoning settings from the stored connection.
   */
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
  /**
   * `thinking_progress` carries `{ estimatedTokens }` when a provider hides its thinking text.
   * `text_reset` (only with `reportRestarts`) means the text streamed so far was dropped by the provider.
   */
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
  finishReason?: string;
  providerMetadata?: unknown;
}

export interface LlmCompleteOptions {
  /**
   * Cancel the provider call itself when `signal` aborts, and reject at once. Off by default: without it an
   * abort is ignored and the call runs to its end, which some callers rely on (a deadline or a pause that must not
   * cut a call short). Turn it on only for calls a user's Stop should end.
   */
  cancelOnAbort?: boolean;
}

export interface LlmGateway {
  complete(request: LlmRequest, signal?: AbortSignal, options?: LlmCompleteOptions): Promise<string>;
  completeRich?(request: LlmRequest, signal?: AbortSignal, options?: LlmCompleteOptions): Promise<LlmCompletion>;
  stream(request: LlmRequest, signal?: AbortSignal): AsyncGenerator<LlmChunk>;
  listModels(connectionId?: string | null): Promise<Array<{ id: string; name?: string; provider?: string }>>;
  embed?(request: LlmEmbeddingRequest, signal?: AbortSignal): Promise<number[][] | null>;
}
