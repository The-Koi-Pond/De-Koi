import type { LlmChunk, LlmRequest } from "../../engine/capabilities/llm";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../../engine/contracts/types/sidecar";
import { useUIStore } from "../stores/ui.store";
import { ApiError, parseRetryAfterMs } from "./api-errors";
import { ignoreLlmStreamCancelFailure } from "./llm-cancel-logging";

export const ADMIN_SECRET_STORAGE_KEY = "marinara-admin-secret";
export const LEGACY_ADMIN_SECRET_STORAGE_KEY = "marinara_admin_secret";
export const REMOTE_FINITE_REQUEST_TIMEOUT_MS = 30_000;
export const REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS = 120_000;
export const REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE =
  "No De-Koi server address is set. Enter it in Settings → Advanced → Remote Runtime URL.";

const INVALID_REMOTE_RUNTIME_URL_MESSAGE =
  "Settings → Advanced → Remote Runtime URL isn't a valid address. Enter a full address like http://pi:7860.";
const UNREACHABLE_REMOTE_RUNTIME_MESSAGE =
  "Can't reach the De-Koi server. Check that it's running and that Settings → Advanced → Remote Runtime URL is right, then try again.";

export interface RuntimeTarget {
  baseUrl: string;
  authorization?: string;
}

export type RemoteRuntimeHealthCheck =
  | {
      status: "ok" | "not-writable";
      message: string;
      health: {
        ok: boolean;
        runtime?: string;
        writable?: boolean;
      };
    }
  | {
      status: "unconfigured" | "invalid" | "unreachable";
      message: string;
      health?: {
        ok?: boolean;
        runtime?: string;
        writable?: boolean;
      };
    };

interface RemoteRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number | null;
}

interface RemoteStreamOptions {
  signal?: AbortSignal;
  privileged?: boolean;
}

interface RemoteSseEvent {
  type?: string;
  data?: unknown;
  [key: string]: unknown;
}

const REMOTE_COMMANDS = new Set([
  "admin_clear_all_command",
  "admin_expunge_command",
  "agent_cadence_status",
  "agent_echo_messages_clear",
  "agent_image_upload",
  "agent_memory_clear",
  "agent_memory_get",
  "agent_memory_patch",
  "agent_patch_by_type",
  "agent_run_keeper_review_update",
  "agent_runs_clear_for_chat",
  "agent_runs_list_for_chat",
  "agent_toggle_by_type",
  "agent_type_image_upload",
  "app_settings_update_if_unchanged",
  "avatar_generation_command",
  "avatar_generation_preview_command",
  "avatar_thumbnail_file_path",
  "background_delete",
  "background_job_claim",
  "background_job_enqueue",
  "background_job_finish",
  "background_rename",
  "background_tags_update",
  "background_upload",
  "background_worker_acquire",
  "background_worker_release",
  "backgrounds_list",
  "backgrounds_tags",
  "backup_create",
  "backup_delete",
  "backup_download",
  "backup_list",
  "bot_browser_get",
  "bot_browser_post",
  "character_avatar_remove",
  "character_avatar_upload",
  "character_embedded_lorebook_import",
  "character_export",
  "character_export_png",
  "character_gallery_upload",
  "character_restore_version",
  "character_web_read_page",
  "character_web_search",
  "characters_export_bulk",
  "chat_autonomous_unread_clear",
  "chat_autonomous_unread_mark",
  "chat_branch",
  "chat_connect",
  "chat_disconnect",
  "chat_evict_prompt_snapshots",
  "chat_folder_reorder",
  "chat_gallery_upload",
  "chat_group_delete",
  "chat_memories_clear",
  "chat_memories_export",
  "chat_memories_import",
  "chat_memories_list",
  "chat_memories_migrate",
  "chat_memories_refresh",
  "chat_memory_capture_commit",
  "chat_memory_capture_preview",
  "chat_memory_correct",
  "chat_memory_create",
  "chat_memory_delete",
  "chat_memory_indexes_rebuild",
  "chat_memory_pin",
  "chat_memory_restore",
  "chat_memory_soft_delete",
  "chat_memory_update",
  "chat_message_add_swipe",
  "chat_message_count",
  "chat_message_delete_swipe",
  "chat_message_set_active_swipe",
  "chat_message_swipes",
  "chat_message_update_content_if_unchanged",
  "chat_messages_bulk_delete",
  "chat_messages_search",
  "chat_note_delete",
  "chat_notes_clear",
  "chat_notes_list",
  "chat_preset_set_active",
  "chat_sibling_conversation_context",
  "chat_summary_maps_patch",
  "chat_update_if_unchanged",
  "connection_diagnose_claude_subscription",
  "connection_folder_reorder",
  "connection_image_upload",
  "connection_models",
  "connection_move",
  "connection_openrouter_login_finish",
  "connection_openrouter_login_start",
  "connection_openrouter_login_status",
  "connection_save_default_parameters",
  "connection_test",
  "connection_test_image",
  "connection_test_message",
  "custom_tool_capabilities",
  "custom_tool_execute",
  "deki_prompt",
  "deki_workspace_abort",
  "deki_workspace_approve",
  "deki_workspace_reject",
  "deki_workspace_status",
  "discord_webhook_send",
  "extension_reconnect_data",
  "extension_remove",
  "extension_retained_data_list",
  "extension_retained_data_purge",
  "fanfic_web_research",
  "fonts_google_download",
  "fonts_list",
  "fonts_upload",
  "gif_config",
  "gif_search",
  "gif_update_config",
  "global_gallery_upload",
  "google_ai_plan_auth_status",
  "google_ai_plan_disconnect",
  "google_ai_plan_login_finish",
  "google_ai_plan_login_start",
  "google_ai_plan_login_status",
  "image_generate",
  "import_list_directory",
  "import_marinara",
  "import_marinara_file",
  "import_st_bulk_run",
  "import_st_bulk_scan",
  "import_st_character",
  "import_st_character_batch",
  "import_st_character_inspect",
  "import_st_chat",
  "import_st_chat_into_group",
  "import_st_lorebook",
  "import_st_preset",
  "knowledge_edge_approve",
  "knowledge_edge_capabilities",
  "knowledge_edge_invalidate",
  "knowledge_edge_query",
  "knowledge_edge_upsert",
  "knowledge_source_delete",
  "knowledge_source_text",
  "knowledge_source_upload",
  "knowledge_sources_list",
  "llm_complete",
  "llm_embed",
  "llm_list_models",
  "llm_stream_cancel",
  "load_url_binary",
  "local_sidecar_delete_model",
  "local_sidecar_download_cancel",
  "local_sidecar_download_curated",
  "local_sidecar_download_custom",
  "local_sidecar_list_huggingface_models",
  "local_sidecar_log_tail",
  "local_sidecar_restart",
  "local_sidecar_runtime_install",
  "local_sidecar_start",
  "local_sidecar_status",
  "local_sidecar_stop",
  "local_sidecar_test_message",
  "local_sidecar_update_config",
  "lorebook_entries_list_by_lorebook_ids",
  "lorebook_entry_reorder",
  "lorebook_export",
  "lorebook_folder_reorder",
  "lorebook_image_upload",
  "lorebook_vectorize",
  "lorebooks_export_bulk",
  "managed_asset_thumbnail_file_path",
  "memory_capture_job_update",
  "memory_capture_memory_create",
  "memory_capture_memory_update",
  "memory_capture_message_extra_patch",
  "memory_capture_worker_acquire",
  "memory_capture_worker_release",
  "memory_cleanup_apply",
  "memory_cleanup_undo",
  "memory_create",
  "memory_delete",
  "memory_get",
  "memory_index_delete_for_memory",
  "memory_index_health",
  "memory_index_query",
  "memory_index_query_batch",
  "memory_index_rebuild_lexical",
  "memory_index_upsert",
  "memory_maintenance_job_update",
  "memory_maintenance_worker_acquire",
  "memory_maintenance_worker_release",
  "memory_query",
  "memory_query_batch",
  "memory_query_semantic",
  "memory_update",
  "music_devices",
  "music_disconnect",
  "music_fresh_pick",
  "music_pause",
  "music_play",
  "music_playback_state",
  "music_playlists",
  "music_resume",
  "music_search_candidates",
  "music_set_volume",
  "music_settings",
  "music_sign_in_finish",
  "music_sign_in_start",
  "music_sign_in_status",
  "music_status",
  "music_stop",
  "music_update_settings",
  "npc_avatar_upload",
  "persona_activate",
  "persona_avatar_upload",
  "persona_export",
  "persona_gallery_upload",
  "personas_export_bulk",
  "professor_mari_prompt",
  "profile_import",
  "prompt_export",
  "prompt_nested_reorder",
  "prompt_preset_bundle",
  "prompt_set_default",
  "prompts_export_bulk",
  "regex_script_reorder",
  "sprite_capabilities_command",
  "sprite_cleanup",
  "sprite_cleanup_restore",
  "sprite_cleanup_saved",
  "sprite_cleanup_status_command",
  "sprite_delete",
  "sprite_export",
  "sprite_generate_sheet",
  "sprite_generate_sheet_preview",
  "sprite_list",
  "sprite_upload",
  "sprite_upload_bulk",
  "storage_create",
  "storage_delete",
  "storage_delete_chats",
  "storage_duplicate",
  "storage_get",
  "storage_list",
  "storage_update",
  "story_consolidation_job_update",
  "story_consolidation_projection_commit",
  "stt_transcribe",
  "theme_set_active",
  "tracker_snapshot_get",
  "tracker_snapshot_latest",
  "tracker_snapshot_save",
  "tracker_snapshot_select",
  "translate_text_command",
  "tts_config",
  "tts_speak",
  "tts_update_config",
  "tts_voice_note",
  "tts_voices",
  "update_apply",
  "update_check",
]);

const PRIVILEGED_REMOTE_COMMANDS = new Set([
  "profile_import",
  "backup_create",
  "backup_list",
  "backup_delete",
  "backup_download",
  "import_list_directory",
  "import_st_bulk_scan",
  "import_st_bulk_run",
  "admin_expunge_command",
  "admin_clear_all_command",
  "update_apply",
  "local_sidecar_status",
  "local_sidecar_log_tail",
  "local_sidecar_update_config",
  "local_sidecar_runtime_install",
  "local_sidecar_download_curated",
  "local_sidecar_list_huggingface_models",
  "local_sidecar_download_custom",
  "local_sidecar_download_cancel",
  "local_sidecar_delete_model",
  "local_sidecar_start",
  "local_sidecar_stop",
  "local_sidecar_restart",
  "local_sidecar_test_message",
]);

let runtimeGenerationSubscribed = false;
let runtimeGenerationValue = 0;
let lastObservedRemoteRuntimeUrl = "";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { name?: unknown }).name === "AbortError";
}

function createAbortError(reason?: unknown): unknown {
  if (reason !== undefined) return reason;
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function encodeBasicAuth(username: string, password: string): string {
  const credentials = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  if (typeof TextEncoder !== "undefined" && typeof btoa === "function") {
    const bytes = new TextEncoder().encode(credentials);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]!);
    }
    return `Basic ${btoa(binary)}`;
  }
  return `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`;
}

function parseRemoteRuntimeUrl(rawUrl: string): RuntimeTarget | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(INVALID_REMOTE_RUNTIME_URL_MESSAGE, 400, { code: "invalid_remote_runtime_url" });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiError(INVALID_REMOTE_RUNTIME_URL_MESSAGE, 400, { code: "invalid_remote_runtime_url" });
  }
  const authorization =
    parsed.username || parsed.password ? encodeBasicAuth(parsed.username, parsed.password) : undefined;
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  const baseUrl = parsed.toString().replace(/\/+$/, "");
  return authorization ? { baseUrl, authorization } : { baseUrl };
}

function requestUsesLocalSidecar(body: unknown): boolean {
  if (!isPlainRecord(body)) return false;
  if (body.connectionId === LOCAL_SIDECAR_CONNECTION_ID || body.connection_id === LOCAL_SIDECAR_CONNECTION_ID) {
    return true;
  }
  if (typeof body.provider === "string" && body.provider.trim() === "sidecar") {
    return true;
  }
  if (isPlainRecord(body.connection)) {
    const conn = body.connection;
    if (
      conn.id === LOCAL_SIDECAR_CONNECTION_ID ||
      (typeof conn.provider === "string" && conn.provider.trim() === "sidecar") ||
      conn.embeddingConnectionId === LOCAL_SIDECAR_CONNECTION_ID
    ) {
      return true;
    }
  }
  return false;
}

function remoteInvokeRequiresAdmin(command: string, args?: Record<string, unknown>): boolean {
  if (PRIVILEGED_REMOTE_COMMANDS.has(command)) return true;
  if (command === "tts_update_config") return true;
  if ((command === "storage_create" || command === "storage_update") && args?.entity === "connections") {
    return true;
  }
  if (command === "llm_complete" && requestUsesLocalSidecar(args?.request)) {
    return true;
  }
  if ((command === "llm_embed" || command === "lorebook_vectorize") && requestUsesLocalSidecar(args?.body)) {
    return true;
  }
  if (
    (command === "connection_test" || command === "connection_test_message" || command === "connection_models") &&
    args?.id === LOCAL_SIDECAR_CONNECTION_ID
  ) {
    return true;
  }
  if (command === "llm_list_models" && args?.connectionId === LOCAL_SIDECAR_CONNECTION_ID) {
    return true;
  }
  return false;
}

function normalizeHeadersInit(extra?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!extra) return result;
  if (typeof Headers !== "undefined" && extra instanceof Headers) {
    extra.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(extra)) {
    for (const [key, value] of extra) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function createTimeoutError(timeoutMs: number): ApiError {
  return new ApiError("The De-Koi server took too long to answer. Check that it's running and try again.", 504, {
    code: "remote_runtime_timeout",
    timeoutMs,
  });
}

function createUnreachableError(cause: unknown, extraDetails?: Record<string, unknown>): ApiError {
  return new ApiError(UNREACHABLE_REMOTE_RUNTIME_MESSAGE, 503, {
    code: "remote_runtime_unreachable",
    cause,
    causeMessage: cause instanceof Error ? cause.message : String(cause ?? ""),
    ...extraDetails,
  });
}

async function withFiniteDeadline<T>(
  options: RemoteRequestOptions | undefined,
  operation: (signal: AbortSignal | undefined) => Promise<T>,
): Promise<T> {
  const callerSignal = options?.signal;
  if (callerSignal?.aborted) {
    throw createAbortError(callerSignal.reason);
  }
  const timeoutMs = options?.timeoutMs === undefined ? REMOTE_FINITE_REQUEST_TIMEOUT_MS : options.timeoutMs;
  if (timeoutMs === null) {
    return operation(callerSignal);
  }

  const controller = new AbortController();
  let callerAborted = false;
  let timedOut = false;

  const onCallerAbort = () => {
    callerAborted = true;
    controller.abort(createAbortError(callerSignal?.reason));
  };
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(createTimeoutError(timeoutMs));
  }, timeoutMs);

  try {
    return await operation(controller.signal);
  } catch (error) {
    if (callerAborted) {
      throw createAbortError(callerSignal?.reason);
    }
    if (timedOut) {
      throw createTimeoutError(timeoutMs);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

export function hasEmbeddedTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

export function sameOriginRemoteRuntimeUrl(): string {
  if (typeof window === "undefined" || hasEmbeddedTauriRuntime()) return "";
  const { protocol, origin } = window.location;
  if ((protocol === "http:" || protocol === "https:") && origin && origin !== "null") {
    return origin;
  }
  return "";
}

export function unconfiguredRemoteRuntimeHealth(): RemoteRuntimeHealthCheck {
  return {
    status: "unconfigured",
    message: REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE,
  };
}

export function remoteRuntimeNotConfiguredError(): ApiError {
  return new ApiError(REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE, 400, {
    code: "remote_runtime_not_configured",
  });
}

export function remoteRuntimeGeneration(): number {
  if (!runtimeGenerationSubscribed) {
    runtimeGenerationSubscribed = true;
    lastObservedRemoteRuntimeUrl = useUIStore.getState().remoteRuntimeUrl;
    useUIStore.subscribe((state) => {
      if (state.remoteRuntimeUrl !== lastObservedRemoteRuntimeUrl) {
        lastObservedRemoteRuntimeUrl = state.remoteRuntimeUrl;
        runtimeGenerationValue += 1;
      }
    });
  }
  return runtimeGenerationValue;
}

export function remoteRuntimeTarget(): RuntimeTarget | null {
  const configured = useUIStore.getState().remoteRuntimeUrl.trim();
  const effective = configured || sameOriginRemoteRuntimeUrl();
  return parseRemoteRuntimeUrl(effective);
}

export function isRemoteCommand(command: string): boolean {
  return REMOTE_COMMANDS.has(command);
}

export function remoteHeaders(target: RuntimeTarget, extra?: HeadersInit): Record<string, string> {
  return {
    ...normalizeHeadersInit(extra),
    ...(target.authorization ? { Authorization: target.authorization } : {}),
    "X-Marinara-CSRF": "1",
  };
}

export function readAdminSecretStorage(): string {
  if (typeof window === "undefined") return "";
  try {
    const current = window.localStorage.getItem(ADMIN_SECRET_STORAGE_KEY)?.trim() ?? "";
    if (current) return current;
    const legacy = window.localStorage.getItem(LEGACY_ADMIN_SECRET_STORAGE_KEY)?.trim() ?? "";
    if (legacy) {
      window.localStorage.setItem(ADMIN_SECRET_STORAGE_KEY, legacy);
      window.localStorage.removeItem(LEGACY_ADMIN_SECRET_STORAGE_KEY);
      return legacy;
    }
    return "";
  } catch {
    return "";
  }
}

export function writeAdminSecretStorage(secret: string): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed = secret.trim();
    if (trimmed) {
      window.localStorage.setItem(ADMIN_SECRET_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(ADMIN_SECRET_STORAGE_KEY);
    }
    window.localStorage.removeItem(LEGACY_ADMIN_SECRET_STORAGE_KEY);
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
}

export function remotePrivilegedHeaders(target: RuntimeTarget, extra?: HeadersInit): Record<string, string> {
  const secret = readAdminSecretStorage();
  return {
    ...remoteHeaders(target, extra),
    ...(secret ? { "X-Admin-Secret": secret } : {}),
  };
}

export function remoteFetchInit(init: RequestInit = {}): RequestInit {
  return {
    ...init,
    cache: "no-store",
  };
}

export function isRemoteRuntimeUnreachable(error: unknown): boolean {
  if (!(error instanceof ApiError) || !isPlainRecord(error.details)) return false;
  return error.details.code === "remote_runtime_unreachable";
}

export async function fetchRemoteRuntime(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, remoteFetchInit(init));
  } catch (error) {
    if (error instanceof ApiError || isAbortError(error) || init?.signal?.aborted) {
      throw error;
    }
    throw createUnreachableError(error);
  }
}

export async function checkRemoteRuntimeHealth(
  rawUrl: string,
  options?: RemoteRequestOptions,
): Promise<RemoteRuntimeHealthCheck> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return unconfiguredRemoteRuntimeHealth();
  }

  let target: RuntimeTarget | null;
  try {
    target = parseRemoteRuntimeUrl(trimmed);
  } catch {
    return {
      status: "invalid",
      message: INVALID_REMOTE_RUNTIME_URL_MESSAGE,
    };
  }
  if (!target) {
    return unconfiguredRemoteRuntimeHealth();
  }

  try {
    return await withFiniteDeadline(options, async (signal) => {
      const healthResponse = await fetchRemoteRuntime(`${target.baseUrl}/health?probe=1`, {
        method: "GET",
        headers: remoteHeaders(target),
        signal,
      });
      if (!healthResponse.ok) {
        const error = await readRemoteError(healthResponse);
        return {
          status: "unreachable",
          message: error.message,
        };
      }

      let payload: unknown;
      try {
        payload = await healthResponse.json();
      } catch {
        payload = null;
      }

      const rawHealth = isPlainRecord(payload)
        ? {
            ok: payload.ok === true,
            runtime: typeof payload.runtime === "string" ? payload.runtime : undefined,
            writable: typeof payload.writable === "boolean" ? payload.writable : undefined,
          }
        : null;

      if (
        !rawHealth ||
        !rawHealth.ok ||
        (rawHealth.runtime !== "de-koi-server" && rawHealth.runtime !== "marinara-server")
      ) {
        return {
          status: "unreachable",
          message:
            "That address didn't answer like a De-Koi server. Check Settings → Advanced → Remote Runtime URL, and update the server if it's old.",
        };
      }

      const health = {
        ok: true,
        runtime: rawHealth.runtime,
        ...(rawHealth.writable !== undefined ? { writable: rawHealth.writable } : {}),
      };

      if (health.writable === false) {
        return {
          status: "not-writable",
          message: "The De-Koi server is online, but its data directory isn't writable.",
          health,
        };
      }

      const probeResponse = await fetchRemoteRuntime(`${target.baseUrl}/api/invoke`, {
        method: "POST",
        headers: remoteHeaders(target, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          command: "storage_list",
          args: { entity: "chats", options: { limit: 1 } },
        }),
        signal,
      });

      if (probeResponse.status === 429) {
        return {
          status: "ok",
          message:
            "The De-Koi server is online, but it's getting too many requests from this device right now. Wait a minute before trying again.",
          health,
        };
      }

      if (!probeResponse.ok) {
        const error = await readRemoteError(probeResponse);
        return {
          status: "unreachable",
          message: error.message,
          health,
        };
      }

      return {
        status: "ok",
        message: "Connected to the De-Koi server.",
        health,
      };
    });
  } catch (error) {
    if (isRemoteRuntimeUnreachable(error)) {
      return {
        status: "unreachable",
        message: (error as ApiError).message,
      };
    }
    throw error;
  }
}

function mapKnownRemoteErrorMessage(code: string, serverMessage: string, retryAfterMs: number | null): string | null {
  switch (code) {
    case "rate_limited": {
      if (retryAfterMs !== null && retryAfterMs > 0) {
        const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
        return `The De-Koi server is getting too many requests from this device. Wait ${seconds} second${seconds === 1 ? "" : "s"} and try again.`;
      }
      return "The De-Koi server is getting too many requests from this device. Wait a moment and try again.";
    }
    case "request_body_too_large":
      return "That request is larger than the De-Koi server allows.";
    case "admin_access_required":
      if (serverMessage.includes("ADMIN_SECRET")) {
        return "This action requires Admin Access, and the De-Koi server has no ADMIN_SECRET set. Set ADMIN_SECRET on the server and enter it in Settings → Advanced → Admin Access.";
      }
      return "This action requires Admin Access. Enter the server's ADMIN_SECRET in Settings → Advanced → Admin Access.";
    case "admin_access_invalid":
      return "The Admin Access secret doesn't match the server's ADMIN_SECRET. Re-enter it in Settings → Advanced → Admin Access.";
    case "csrf_origin_not_trusted":
    case "csrf_referer_not_trusted":
    case "csrf_cross_site":
      return "The De-Koi server blocked this request's browser origin. Check ALLOWED_ORIGINS or open De-Koi from the server's own address.";
    case "remote_auth_required":
      return "The De-Koi server requires a username and password. Include them in Settings → Advanced → Remote Runtime URL.";
    default:
      return null;
  }
}

function stripTextPreview(raw: string): string {
  const cleaned = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 500 ? `${cleaned.slice(0, 500)}…` : cleaned;
}

export async function readRemoteError(response: Response): Promise<ApiError> {
  const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
  const rawText = await response.text().catch(() => "");
  let parsed: Record<string, unknown> | null = null;
  if (rawText.trim()) {
    try {
      const value: unknown = JSON.parse(rawText);
      if (isPlainRecord(value)) parsed = value;
    } catch {
      parsed = null;
    }
  }

  if (parsed) {
    const code = typeof parsed.code === "string" ? parsed.code.trim() : "";
    const serverMessage =
      typeof parsed.message === "string" && parsed.message.trim()
        ? parsed.message.trim()
        : typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : "";

    const details: Record<string, unknown> = {
      ...parsed,
      ...(retryAfterMs !== null ? { retryAfterMs } : {}),
    };

    if (serverMessage.includes("Unsupported storage entity: deki-sessions")) {
      return new ApiError(
        "This De-Koi server is older than the web app and cannot store Deki sessions. Update and restart the server, then refresh this page.",
        response.status,
        details,
      );
    }

    const mapped = code ? mapKnownRemoteErrorMessage(code, serverMessage, retryAfterMs) : null;
    if (mapped) {
      return new ApiError(mapped, response.status, details);
    }

    if (serverMessage) {
      return new ApiError(serverMessage, response.status, details);
    }

    return new ApiError(
      `The De-Koi server answered with HTTP ${response.status}. Make sure the De-Koi server is running, then try again.`,
      response.status,
      details,
    );
  }

  const preview = stripTextPreview(rawText);
  const baseMessage = `The De-Koi server answered with HTTP ${response.status}. Make sure the De-Koi server is running, then try again.`;
  const message = preview ? `${baseMessage} Details: ${preview}` : baseMessage;
  const details: Record<string, unknown> = {
    ...(preview ? { body: preview } : {}),
    ...(retryAfterMs !== null ? { retryAfterMs } : {}),
  };
  return new ApiError(message, response.status, details);
}

export async function invokeRemote<T>(
  command: string,
  args?: Record<string, unknown>,
  options?: RemoteRequestOptions,
): Promise<T> {
  const target = remoteRuntimeTarget();
  if (!target) {
    throw remoteRuntimeNotConfiguredError();
  }
  const headers = remoteInvokeRequiresAdmin(command, args)
    ? remotePrivilegedHeaders(target, { "Content-Type": "application/json" })
    : remoteHeaders(target, { "Content-Type": "application/json" });

  return withFiniteDeadline(options, async (signal) => {
    const response = await fetchRemoteRuntime(`${target.baseUrl}/api/invoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({ command, args: args ?? null }),
      signal,
    });
    if (!response.ok) {
      throw await readRemoteError(response);
    }
    return (await response.json()) as T;
  });
}

function parseSseFrames(buffer: string): { frames: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  return { frames: parts, rest };
}

function extractSseFrameData(frame: string): string | null {
  const dataLines: string[] = [];
  for (const line of frame.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice("data:".length);
    dataLines.push(raw.startsWith(" ") ? raw.slice(1) : raw);
  }
  if (dataLines.length === 0) return null;
  return dataLines.join("\n");
}

function parseSseJson(data: string): RemoteSseEvent | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  const parsed: unknown = JSON.parse(trimmed);
  if (!isPlainRecord(parsed)) return null;
  return parsed;
}

function errorFromSseEvent(event: RemoteSseEvent): ApiError {
  const dataRecord = isPlainRecord(event.data) ? event.data : null;
  const message =
    (typeof dataRecord?.message === "string" && dataRecord.message.trim()) ||
    (typeof dataRecord?.error === "string" && dataRecord.error.trim()) ||
    (typeof event.message === "string" && event.message.trim()) ||
    "Remote stream failed";
  const details = dataRecord ?? (typeof event.code === "string" ? { code: event.code } : event.data);
  return new ApiError(message, 500, details);
}

async function* iterateRemoteSseEvents(response: Response, signal?: AbortSignal): AsyncGenerator<RemoteSseEvent> {
  if (!response.body) {
    const text = await response.text();
    const { frames, rest } = parseSseFrames(text);
    const allFrames = rest.trim() ? [...frames, rest] : frames;
    for (const frame of allFrames) {
      const data = extractSseFrameData(frame);
      if (data === null) continue;
      const event = parseSseJson(data);
      if (!event) continue;
      if (event.type === "error") throw errorFromSseEvent(event);
      yield event;
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (error) {
        if (error instanceof ApiError || isAbortError(error) || signal?.aborted) {
          throw error;
        }
        throw createUnreachableError(error);
      }
      const { done, value } = readResult;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = parseSseFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        const data = extractSseFrameData(frame);
        if (data === null) continue;
        const event = parseSseJson(data);
        if (!event) continue;
        if (event.type === "error") throw errorFromSseEvent(event);
        yield event;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const { frames, rest } = parseSseFrames(buffer);
      const allFrames = rest.trim() ? [...frames, rest] : frames;
      for (const frame of allFrames) {
        const data = extractSseFrameData(frame);
        if (data === null) continue;
        const event = parseSseJson(data);
        if (!event) continue;
        if (event.type === "error") throw errorFromSseEvent(event);
        yield event;
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}

export async function* streamRemoteJsonEvents(
  path: string,
  body: unknown,
  options?: RemoteStreamOptions,
): AsyncGenerator<RemoteSseEvent> {
  const target = remoteRuntimeTarget();
  if (!target) {
    throw remoteRuntimeNotConfiguredError();
  }
  const baseHeaders = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  const headers = options?.privileged
    ? remotePrivilegedHeaders(target, baseHeaders)
    : remoteHeaders(target, baseHeaders);
  const response = await fetchRemoteRuntime(`${target.baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: options?.signal,
  });
  if (!response.ok) {
    throw await readRemoteError(response);
  }
  yield* iterateRemoteSseEvents(response, options?.signal);
}

export async function* streamRemoteFormEvents(
  path: string,
  body: FormData,
  options?: RemoteStreamOptions,
): AsyncGenerator<RemoteSseEvent> {
  const target = remoteRuntimeTarget();
  if (!target) {
    throw remoteRuntimeNotConfiguredError();
  }
  const baseHeaders = { Accept: "text/event-stream" };
  const headers = options?.privileged
    ? remotePrivilegedHeaders(target, baseHeaders)
    : remoteHeaders(target, baseHeaders);
  const response = await fetchRemoteRuntime(`${target.baseUrl}${path}`, {
    method: "POST",
    headers,
    body,
    signal: options?.signal,
  });
  if (!response.ok) {
    throw await readRemoteError(response);
  }
  yield* iterateRemoteSseEvents(response, options?.signal);
}

function normalizeRemoteLlmChunk(event: RemoteSseEvent): LlmChunk | null {
  if (typeof event.type !== "string" || !event.type) return null;
  const text =
    typeof event.text === "string" ? event.text : typeof event.message === "string" ? event.message : undefined;
  let data = event.data;
  if (typeof event.code === "string" && event.code) {
    if (isPlainRecord(data)) {
      data = data.code ? data : { ...data, code: event.code };
    } else if (data === undefined) {
      data = { code: event.code };
    }
  }
  const chunk: LlmChunk = {
    type: event.type as LlmChunk["type"],
    ...(text !== undefined ? { text } : {}),
    ...(data !== undefined ? { data } : {}),
    ...(typeof event.finishReason === "string" ? { finishReason: event.finishReason } : {}),
    ...(event.providerMetadata !== undefined ? { providerMetadata: event.providerMetadata } : {}),
  };
  return chunk;
}

async function readStreamChunkWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  partialOutput: boolean,
  signal?: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(
        new ApiError("The De-Koi server stopped sending updates for this reply. Try again.", 504, {
          code: "remote_runtime_stream_timeout",
          timeoutMs: REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS,
          partialOutput,
        }),
      );
    }, REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS);
  });

  try {
    return await Promise.race([reader.read(), timeoutPromise]);
  } catch (error) {
    if (timedOut) {
      await reader.cancel().catch(() => {});
      throw error;
    }
    if (error instanceof ApiError || isAbortError(error) || signal?.aborted) {
      throw error;
    }
    throw createUnreachableError(error, { partialOutput });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function* streamRemoteLlm(
  streamId: string,
  request: LlmRequest,
  target: RuntimeTarget,
  signal?: AbortSignal,
): AsyncGenerator<LlmChunk> {
  const baseHeaders = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  const headers = requestUsesLocalSidecar(request)
    ? remotePrivilegedHeaders(target, baseHeaders)
    : remoteHeaders(target, baseHeaders);

  const response = await fetchRemoteRuntime(`${target.baseUrl}/api/llm/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify({ streamId, request }),
    signal,
  });

  if (!response.ok) {
    throw await readRemoteError(response);
  }

  let receivedTerminal = false;
  let partialOutput = false;

  const handleFrame = (frame: string): LlmChunk | null => {
    const data = extractSseFrameData(frame);
    if (data === null) return null;
    const event = parseSseJson(data);
    if (!event) return null;
    const chunk = normalizeRemoteLlmChunk(event);
    if (!chunk) return null;
    if (chunk.type === "done" || chunk.type === "error") {
      receivedTerminal = true;
    } else if (chunk.type === "token" || chunk.type === "thinking" || chunk.type === "tool_call") {
      partialOutput = true;
    }
    return chunk;
  };

  if (!response.body) {
    const text = await response.text();
    const { frames, rest } = parseSseFrames(text);
    const allFrames = rest.trim() ? [...frames, rest] : frames;
    for (const frame of allFrames) {
      const chunk = handleFrame(frame);
      if (chunk) yield chunk;
    }
  } else {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await readStreamChunkWithIdleTimeout(reader, partialOutput, signal);
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { frames, rest } = parseSseFrames(buffer);
        buffer = rest;
        for (const frame of frames) {
          const chunk = handleFrame(frame);
          if (chunk) yield chunk;
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        const { frames, rest } = parseSseFrames(buffer);
        const allFrames = rest.trim() ? [...frames, rest] : frames;
        for (const frame of allFrames) {
          const chunk = handleFrame(frame);
          if (chunk) yield chunk;
        }
      }
    } finally {
      reader.releaseLock?.();
    }
  }

  if (!receivedTerminal && !signal?.aborted) {
    throw new ApiError("The reply stream ended before finishing. Try again.", 502, {
      code: "llm_stream_incomplete",
      partialOutput,
    });
  }
}

export async function cancelRemoteLlmStream(
  streamId: string,
  target: RuntimeTarget,
  options?: { keepalive?: boolean },
): Promise<void> {
  await ignoreLlmStreamCancelFailure(
    "remote",
    streamId,
    fetch(
      `${target.baseUrl}/api/llm/stream/${encodeURIComponent(streamId)}/cancel`,
      remoteFetchInit({
        method: "POST",
        headers: remoteHeaders(target),
        ...(options?.keepalive ? { keepalive: true } : {}),
      }),
    ),
  );
}
