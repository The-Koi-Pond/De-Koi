import { Channel } from "@tauri-apps/api/core";
import type {
  LlmChunk,
  LlmCompleteOptions,
  LlmCompletion,
  LlmEmbeddingRequest,
  LlmGateway,
  LlmRequest,
} from "../../engine/capabilities/llm";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../../engine/contracts/types/sidecar";
import { ignoreLlmStreamCancelFailure } from "./llm-cancel-logging";
import { cancelRemoteLlmStream, remoteRuntimeTarget, streamRemoteLlm } from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

const LLM_COMPLETE_TIMEOUT_MS = 300_000;
const TAURI_STREAM_TERMINAL_CLEANUP_GRACE_MS = 250;

const activeStreamCancellers = new Map<string, () => void>();
let unloadCancellationInstalled = false;

function ensureUnloadCancellationInstalled(): void {
  if (unloadCancellationInstalled || typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return;
  }
  unloadCancellationInstalled = true;
  const cancelAll = () => {
    for (const [streamId, cancel] of [...activeStreamCancellers.entries()]) {
      activeStreamCancellers.delete(streamId);
      cancel();
    }
  };
  window.addEventListener("pagehide", cancelAll);
  window.addEventListener("beforeunload", cancelAll);
}

function generateStreamId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `stream-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function streamErrorChunk(raw: unknown): LlmChunk {
  if (!isPlainRecord(raw)) {
    return { type: "error", text: String(raw ?? "LLM stream error") };
  }
  const text =
    typeof raw.text === "string"
      ? raw.text
      : typeof raw.message === "string"
        ? raw.message
        : isPlainRecord(raw.data) && typeof raw.data.message === "string"
          ? raw.data.message
          : "LLM stream error";
  let data = raw.data;
  if (typeof raw.code === "string" && raw.code) {
    if (isPlainRecord(data)) {
      data = data.code ? data : { ...data, code: raw.code };
    } else if (data === undefined) {
      data = { code: raw.code };
    }
  }
  return {
    type: "error",
    text,
    ...(data !== undefined ? { data } : {}),
  };
}

function normalizeTauriStreamChunk(raw: unknown): LlmChunk | null {
  if (!isPlainRecord(raw) || typeof raw.type !== "string" || !raw.type) return null;
  if (raw.type === "error") return streamErrorChunk(raw);
  return raw as unknown as LlmChunk;
}

async function resolveDirectCallRequest(request: LlmRequest): Promise<LlmRequest> {
  const { parametersResolved, ...cleanRequest } = request;
  const connectionId = cleanRequest.connectionId?.trim();
  if (
    parametersResolved === true ||
    !connectionId ||
    connectionId === "random" ||
    connectionId === LOCAL_SIDECAR_CONNECTION_ID
  ) {
    return cleanRequest;
  }

  try {
    const [{ withInheritedConnectionParameters }, { storageApi }] = await Promise.all([
      import("../../engine/generation/direct-call-parameters"),
      import("./storage-api"),
    ]);
    const connection = await storageApi.get<Record<string, unknown>>("connections", connectionId);
    if (!connection || typeof connection !== "object") return cleanRequest;
    const parameters = withInheritedConnectionParameters(connection, cleanRequest.parameters);
    if (parameters === cleanRequest.parameters) return cleanRequest;
    return { ...cleanRequest, parameters };
  } catch (error) {
    console.warn("[llm] Failed to load stored connection settings for direct call; continuing unchanged", error);
    return cleanRequest;
  }
}

async function completeRich(
  request: LlmRequest,
  signal?: AbortSignal,
  options?: LlmCompleteOptions,
): Promise<LlmCompletion> {
  const cancelOnAbort = options?.cancelOnAbort === true;
  if (cancelOnAbort && signal?.aborted) {
    throw createAbortError(signal.reason);
  }

  const resolvedRequest = await resolveDirectCallRequest(request);

  if (cancelOnAbort && signal) {
    if (signal.aborted) {
      throw createAbortError(signal.reason);
    }
    const cancelId = generateStreamId();
    let onAbort: (() => void) | undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        void ignoreLlmStreamCancelFailure("tauri", cancelId, invokeTauri("llm_stream_cancel", { streamId: cancelId }));
        reject(createAbortError(signal.reason));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });

    const invokePromise = invokeTauri<LlmCompletion>(
      "llm_complete",
      { request: resolvedRequest, cancelId },
      { timeoutMs: LLM_COMPLETE_TIMEOUT_MS, signal },
    );
    // Avoid unhandled rejection if abortPromise wins the race first.
    invokePromise.catch(() => {});

    try {
      return await Promise.race([invokePromise, abortPromise]);
    } finally {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  return invokeTauri<LlmCompletion>(
    "llm_complete",
    { request: resolvedRequest },
    { timeoutMs: LLM_COMPLETE_TIMEOUT_MS },
  );
}

async function complete(request: LlmRequest, signal?: AbortSignal, options?: LlmCompleteOptions): Promise<string> {
  const result = await completeRich(request, signal, options);
  return typeof result?.content === "string" ? result.content : "";
}

async function embed(request: LlmEmbeddingRequest, signal?: AbortSignal): Promise<number[][] | null> {
  const response = await invokeTauri<{ data?: Array<{ embedding?: unknown }> }>(
    "llm_embed",
    {
      body: {
        input: request.texts,
        connectionId: request.connectionId ?? null,
        model: request.model ?? null,
      },
    },
    signal ? { signal } : undefined,
  );
  if (!response || !Array.isArray(response.data) || response.data.length === 0) {
    return null;
  }
  const vectors: number[][] = [];
  for (const item of response.data) {
    const embedding = item?.embedding;
    if (!Array.isArray(embedding)) return null;
    const vector = embedding.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    if (vector.length === 0) return null;
    vectors.push(vector);
  }
  return vectors;
}

async function listModels(
  connectionId?: string | null,
): Promise<Array<{ id: string; name?: string; provider?: string }>> {
  return invokeTauri<Array<{ id: string; name?: string; provider?: string }>>("llm_list_models", {
    connectionId: connectionId ?? null,
  });
}

async function* stream(request: LlmRequest, signal?: AbortSignal): AsyncGenerator<LlmChunk> {
  ensureUnloadCancellationInstalled();
  const resolvedRequest = await resolveDirectCallRequest(request);
  const streamId = generateStreamId();
  const target = remoteRuntimeTarget();

  if (target) {
    let finished = false;
    let cancelSent = false;
    const cancelRemote = (keepalive = false) => {
      if (cancelSent) return;
      cancelSent = true;
      void cancelRemoteLlmStream(streamId, target, keepalive ? { keepalive: true } : undefined);
    };

    activeStreamCancellers.set(streamId, () => cancelRemote(true));
    const onAbort = () => cancelRemote(false);
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      for await (const chunk of streamRemoteLlm(streamId, resolvedRequest, target, signal)) {
        if (chunk.type === "done") {
          finished = true;
          continue;
        }
        if (chunk.type === "error") {
          finished = true;
          yield chunk;
          return;
        }
        yield chunk;
      }
      finished = true;
    } finally {
      activeStreamCancellers.delete(streamId);
      signal?.removeEventListener("abort", onAbort);
      if (!finished) {
        cancelRemote(false);
      }
    }
    return;
  }

  const queue: LlmChunk[] = [];
  let notify: (() => void) | null = null;
  let invokeSettled = false;
  let invokeError: unknown = null;
  let sawTerminal = false;
  let cancelSent = false;

  const wake = () => {
    const fn = notify;
    notify = null;
    fn?.();
  };

  const cancelTauri = () => {
    if (cancelSent) return;
    cancelSent = true;
    void ignoreLlmStreamCancelFailure("tauri", streamId, invokeTauri("llm_stream_cancel", { streamId }));
  };

  activeStreamCancellers.set(streamId, cancelTauri);
  const onAbort = () => {
    cancelTauri();
    wake();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const channel = new Channel<unknown>((event) => {
    const chunk = normalizeTauriStreamChunk(event);
    if (!chunk) return;
    if (chunk.type === "done" || chunk.type === "error") {
      sawTerminal = true;
    }
    queue.push(chunk);
    wake();
  });

  const invokePromise = invokeTauri<void>("llm_stream_channel", {
    streamId,
    request: resolvedRequest,
    onEvent: channel,
  }).then(
    () => {
      invokeSettled = true;
      wake();
    },
    (error: unknown) => {
      invokeSettled = true;
      invokeError = error;
      wake();
    },
  );

  try {
    while (true) {
      while (queue.length > 0) {
        const chunk = queue.shift()!;
        yield chunk;
        if (chunk.type === "done" || chunk.type === "error") {
          return;
        }
      }
      if (signal?.aborted) {
        return;
      }
      if (invokeSettled) {
        if (invokeError !== null) {
          throw invokeError;
        }
        return;
      }
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  } finally {
    activeStreamCancellers.delete(streamId);
    signal?.removeEventListener("abort", onAbort);
    if (sawTerminal && !invokeSettled) {
      await Promise.race([
        invokePromise,
        new Promise<void>((resolve) => setTimeout(resolve, TAURI_STREAM_TERMINAL_CLEANUP_GRACE_MS)),
      ]);
    }
    if (!invokeSettled) {
      cancelTauri();
    }
  }
}

export const llmApi: LlmGateway = {
  complete,
  completeRich,
  embed,
  stream,
  listModels,
};
