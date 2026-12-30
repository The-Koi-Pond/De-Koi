import { invoke } from "@tauri-apps/api/core";
import { measurePerformanceAsync } from "../lib/performance-diagnostics";
import { ApiError } from "./api-errors";
import { invokeRemote, isRemoteCommand, remoteRuntimeNotConfiguredError, remoteRuntimeTarget } from "./remote-runtime";

function statusForTauriErrorCode(code: string): number {
  switch (code) {
    case "not_found":
      return 404;
    case "invalid_input":
    case "invalid_image":
      return 400;
    case "connection_in_use":
      return 409;
    case "sprite_generation_timeout":
      return 504;
    default:
      return 500;
  }
}

function normalizeTauriError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  let record: Record<string, unknown> | null = null;
  if (error && typeof error === "object" && !Array.isArray(error)) {
    record = error as Record<string, unknown>;
  } else if (typeof error === "string") {
    try {
      const parsed: unknown = JSON.parse(error);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>;
      }
    } catch {
      return new ApiError(error, 500);
    }
  }

  if (record) {
    const code = typeof record.code === "string" ? record.code.trim() : "";
    const message =
      typeof record.message === "string" && record.message.trim()
        ? record.message.trim()
        : error instanceof Error && error.message.trim()
          ? error.message.trim()
          : "Desktop runtime command failed.";
    const status = code ? statusForTauriErrorCode(code) : 500;
    return new ApiError(message, status, record);
  }

  if (error instanceof Error) {
    return new ApiError(error.message || "Desktop runtime command failed.", 500);
  }

  return new ApiError(String(error ?? "Desktop runtime command failed."), 500, error);
}

export function hasEmbeddedTauriIpc(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

export async function invokeTauri<T>(
  command: string,
  args?: Record<string, unknown>,
  options?: { signal?: AbortSignal; timeoutMs?: number | null },
): Promise<T> {
  if (remoteRuntimeTarget() && isRemoteCommand(command)) {
    return measurePerformanceAsync({ category: "ipc", name: command, details: { runtime: "remote" } }, () =>
      options !== undefined ? invokeRemote<T>(command, args, options) : invokeRemote<T>(command, args),
    );
  }

  if (!hasEmbeddedTauriIpc()) {
    if (isRemoteCommand(command)) {
      throw remoteRuntimeNotConfiguredError();
    }
    throw new ApiError("This only works in the De-Koi desktop app.", 400);
  }

  return measurePerformanceAsync({ category: "ipc", name: command, details: { runtime: "embedded" } }, async () => {
    try {
      return await invoke<T>(command, args);
    } catch (error) {
      throw normalizeTauriError(error);
    }
  });
}
