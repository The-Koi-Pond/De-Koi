import type { LlmChunk, LlmRequest } from "../../engine/capabilities/llm";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../../engine/contracts/types/sidecar";
import { useUIStore } from "../stores/ui.store";
import { ApiError, parseRetryAfterMs } from "./api-errors";
import { ignoreLlmStreamCancelFailure } from "./llm-cancel-logging";
import { isRecord } from "../../engine/shared/value-readers";

const REMOTE_COMMANDS = new Set([
  "character_web_search",
  "character_web_read_page",
  "fanfic_web_research",
  "load_url_binary",
  "profile_import",
  "backup_create",
  "backup_list",
  "backup_delete",
  "backup_download",
  "prompt_export",
  "prompts_export_bulk",
  "character_export",
  "character_export_png",
  "character_embedded_lorebook_import",
  "characters_export_bulk",
  "persona_export",
  "personas_export_bulk",
  "lorebook_export",
  "lorebooks_export_bulk",
  "lorebook_vectorize",
  "backgrounds_list",
  "backgrounds_tags",
  "background_upload",
  "background_delete",
  "background_tags_update",
  "background_rename",
  "fonts_list",
  "fonts_google_download",
  "fonts_upload",
  "bot_browser_get",
  "bot_browser_post",
  "gif_config",
  "gif_update_config",
  "gif_search",
  "tts_config",
  "tts_update_config",
  "tts_voices",
  "tts_speak",
  "tts_voice_note",
  "stt_transcribe",
  "translate_text_command",
  "discord_webhook_send",
  "music_status",
  "music_search_candidates",
  "music_play",
  "music_pause",
  "music_stop",
  "music_set_volume",
  "music_fresh_pick",
  "music_resume",
  "music_playback_state",
  "music_settings",
  "music_update_settings",
  "music_sign_in_start",
  "music_sign_in_status",
  "music_sign_in_finish",
  "music_disconnect",
  "music_playlists",
  "music_devices",
  "knowledge_sources_list",
  "knowledge_source_upload",
  "knowledge_source_delete",
  "knowledge_source_text",
  "import_marinara",
  "import_marinara_file",
  "import_st_character",
  "import_st_character_batch",
  "import_st_character_inspect",
  "import_st_chat",
  "import_st_chat_into_group",
  "import_st_preset",
  "import_st_lorebook",
  "import_list_directory",
  "import_st_bulk_scan",
  "import_st_bulk_run",
  "custom_tool_execute",
  "custom_tool_capabilities",
  "agent_patch_by_type",
  "agent_toggle_by_type",
  "agent_cadence_status",
  "storage_list",
  "lorebook_entries_list_by_lorebook_ids",
  "storage_get",
  "prompt_preset_bundle",
  "prompt_nested_reorder",
  "prompt_set_default",
  "theme_set_active",
  "extension_remove",
  "extension_retained_data_list",
  "extension_reconnect_data",
  "extension_retained_data_purge",
  "chat_preset_set_active",
  "chat_folder_reorder",
  "regex_script_reorder",
  "storage_create",
  "storage_update",
  "app_settings_update_if_unchanged",
  "agent_run_keeper_review_update",
  "chat_update_if_unchanged",
  "storage_delete",
  "storage_delete_chats",
  "storage_duplicate",
  "connection_folder_reorder",
  "lorebook_entry_reorder",
  "lorebook_folder_reorder",
  "connection_move",
  "chat_message_add_swipe",
  "chat_message_update_content_if_unchanged",
  "chat_message_set_active_swipe",
  "chat_message_delete_swipe",
  "chat_evict_prompt_snapshots",
  "chat_autonomous_unread_mark",
  "chat_autonomous_unread_clear",
  "chat_summary_maps_patch",
  "tracker_snapshot_latest",
  "tracker_snapshot_get",
  "tracker_snapshot_select",
  "tracker_snapshot_save",
  "chat_memories_list",
  "chat_memory_create",
  "chat_memory_delete",
  "chat_memory_update",
  "chat_memory_soft_delete",
  "chat_memory_restore",
  "chat_memory_pin",
  "chat_memory_correct",
  "chat_memories_clear",
  "chat_memories_refresh",
  "chat_memory_capture_preview",
  "chat_memory_capture_commit",
  "chat_memories_migrate",
  "chat_memory_indexes_rebuild",
  "chat_memories_export",
  "chat_memories_import",
  "chat_notes_list",
  "chat_note_delete",
  "chat_notes_clear",
  "chat_group_delete",
  "chat_messages_bulk_delete",
  "chat_message_count",
  "chat_sibling_conversation_context",
  "chat_messages_search",
  "chat_branch",
  "chat_message_swipes",
  "chat_connect",
  "chat_disconnect",
  "memory_create",
  "memory_get",
  "memory_update",
  "memory_delete",
  "memory_query",
  "memory_query_batch",
  "memory_query_semantic",
  "knowledge_edge_capabilities",
  "knowledge_edge_upsert",
  "knowledge_edge_query",
  "knowledge_edge_approve",
  "knowledge_edge_invalidate",
  "memory_cleanup_apply",
  "memory_cleanup_undo",
  "background_job_enqueue",
  "background_job_claim",
  "background_job_finish",
  "background_worker_acquire",
  "background_worker_release",
  "memory_capture_worker_acquire",
  "memory_capture_memory_create",
  "memory_capture_memory_update",
  "memory_capture_message_extra_patch",
  "memory_capture_job_update",
  "memory_capture_worker_release",
  "story_consolidation_job_update",
  "story_consolidation_projection_commit",
  "memory_maintenance_worker_acquire",
  "memory_maintenance_job_update",
  "memory_maintenance_worker_release",
  "memory_index_upsert",
  "memory_index_health",
  "memory_index_delete_for_memory",
  "memory_index_rebuild_lexical",
  "memory_index_query",
  "memory_index_query_batch",
  "admin_expunge_command",
  "admin_clear_all_command",
  "agent_memory_get",
  "agent_memory_patch",
  "agent_memory_clear",
  "agent_runs_clear_for_chat",
  "agent_runs_list_for_chat",
  "agent_echo_messages_clear",
  "sprite_capabilities_command",
  "sprite_cleanup_status_command",
  "sprite_generate_sheet",
  "sprite_generate_sheet_preview",
  "sprite_cleanup",
  "sprite_list",
  "sprite_export",
  "sprite_upload",
  "sprite_upload_bulk",
  "sprite_delete",
  "sprite_cleanup_saved",
  "sprite_cleanup_restore",
  "avatar_generation_preview_command",
  "avatar_generation_command",
  "image_generate",
  "character_gallery_upload",
  "persona_gallery_upload",
  "global_gallery_upload",
  "chat_gallery_upload",
  "connection_test",
  "connection_test_message",
  "connection_test_image",
  "connection_diagnose_claude_subscription",
  "connection_models",
  "connection_save_default_parameters",
  "connection_openrouter_login_start",
  "connection_openrouter_login_status",
  "connection_openrouter_login_finish",
  "google_ai_plan_auth_status",
  "google_ai_plan_login_start",
  "google_ai_plan_login_status",
  "google_ai_plan_login_finish",
  "google_ai_plan_disconnect",
  "persona_activate",
  "character_avatar_upload",
  "character_avatar_remove",
  "avatar_thumbnail_file_path",
  "managed_asset_thumbnail_file_path",
  "character_restore_version",
  "persona_avatar_upload",
  "npc_avatar_upload",
  "lorebook_image_upload",
  "agent_image_upload",
  "agent_type_image_upload",
  "connection_image_upload",
  "llm_complete",
  "llm_embed",
  "llm_stream_cancel",
  "llm_list_models",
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
  "deki_prompt",
  "deki_workspace_status",
  "deki_workspace_abort",
  "deki_workspace_approve",
  "deki_workspace_reject",
  "professor_mari_prompt",
  "update_check",
  "update_apply",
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
export const ADMIN_SECRET_STORAGE_KEY = "marinara-admin-secret";
export const LEGACY_ADMIN_SECRET_STORAGE_KEY = "marinara_admin_secret";
const REMOTE_RUNTIME_MARKERS = new Set(["de-koi-server", "marinara-server"]);
/** Finite health and JSON command calls share one end-to-end deadline. Streaming calls remain caller-cancelled. */
export const REMOTE_FINITE_REQUEST_TIMEOUT_MS = 30_000;
export const REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS = 120_000;

export type RuntimeTarget = {
  baseUrl: string;
  authorization?: string;
};

type RemoteRuntimeHealthPayload = {
  ok?: boolean;
  runtime?: string;
  writable?: boolean;
};

export type RemoteRuntimeHealthCheck =
  | { status: "ok"; message: string; health: RemoteRuntimeHealthPayload }
  | { status: "unconfigured"; message: string }
  | { status: "invalid"; message: string }
  | { status: "unreachable"; message: string; health?: RemoteRuntimeHealthPayload }
  | { status: "not-writable"; message: string; health: RemoteRuntimeHealthPayload };

export function hasEmbeddedTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const runtimeWindow = window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
  return Boolean(runtimeWindow.__TAURI__ || runtimeWindow.__TAURI_INTERNALS__);
}

export function sameOriginRemoteRuntimeUrl(): string {
  if (typeof window === "undefined" || hasEmbeddedTauriRuntime()) return "";
  if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return "";
  return window.location.origin;
}

export function unconfiguredRemoteRuntimeHealth(): RemoteRuntimeHealthCheck {
  return hasEmbeddedTauriRuntime()
    ? { status: "unconfigured", message: "Embedded Tauri runtime in use." }
    : { status: "unconfigured", message: REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE };
}

/** Where users enter the De-Koi server address. */
const SERVER_ADDRESS_SETTING = "Settings → Advanced → Remote Runtime URL";
const ADMIN_ACCESS_SETTING = "Settings → Advanced → Admin Access";
export const REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE = `No De-Koi server address is set. Enter it in ${SERVER_ADDRESS_SETTING}.`;

export function remoteRuntimeNotConfiguredError(): ApiError {
  return new ApiError(REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE, 400, { code: "remote_runtime_unconfigured" });
}

/** What the user can do about an HTTP status from the De-Koi server itself, or null when there is nothing specific. */
function serverStatusNextStep(status: number): string | null {
  if (status === 401) return "Check the username and password for the De-Koi server.";
  if (status === 403)
    return "The server refused this page's address. Add it to CORS_ORIGINS and CSRF_TRUSTED_ORIGINS on the server, then restart it.";
  if (status === 404) return `Check that ${SERVER_ADDRESS_SETTING} points at a De-Koi server.`;
  if (status === 502 || status === 503 || status === 504)
    return "Make sure the De-Koi server is running, then try again.";
  return null;
}

function encodeBasicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`)}`;
}

function normalizeRemoteRuntimeUrl(raw: string): RuntimeTarget | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const url = new URL(trimmed);
  let authorization: string | undefined;
  if (url.username || url.password) {
    authorization = encodeBasicAuth(url.username, url.password);
    url.username = "";
    url.password = "";
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return { baseUrl: url.toString().replace(/\/+$/, ""), authorization };
}

let runtimeGeneration = 0;
let runtimeGenerationTracked = false;

/**
 * A number that changes every time the Remote Runtime URL changes, including a
 * switch away and back to the same URL. Callers compare two readings to know
 * whether storage calls between them could have reached different runtimes.
 */
export function remoteRuntimeGeneration(): number {
  if (!runtimeGenerationTracked) {
    runtimeGenerationTracked = true;
    useUIStore.subscribe((state, previous) => {
      if (state.remoteRuntimeUrl !== previous.remoteRuntimeUrl) runtimeGeneration += 1;
    });
  }
  return runtimeGeneration;
}

export function remoteRuntimeTarget(): RuntimeTarget | null {
  const configured = useUIStore.getState().remoteRuntimeUrl.trim();
  const raw = configured || sameOriginRemoteRuntimeUrl();
  try {
    return normalizeRemoteRuntimeUrl(raw);
  } catch {
    throw new ApiError("Invalid Remote Runtime URL. Check Settings and enter a valid runtime URL.", 400, {
      code: "invalid_remote_runtime_url",
    });
  }
}

export function isRemoteCommand(command: string): boolean {
  return REMOTE_COMMANDS.has(command);
}

export function remoteHeaders(target: RuntimeTarget, extra?: HeadersInit): HeadersInit {
  return {
    ...(target.authorization ? { Authorization: target.authorization } : {}),
    ...extra,
    "X-Marinara-CSRF": "1",
  };
}

export function remotePrivilegedHeaders(target: RuntimeTarget, extra?: HeadersInit): HeadersInit {
  return remoteHeaders(target, {
    ...extra,
    ...adminSecretHeader(),
  });
}

export function remoteFetchInit(init: RequestInit): RequestInit {
  return {
    ...init,
    cache: "no-store",
  };
}

function tryWriteAdminSecretStorage(write: () => void): void {
  try {
    write();
  } catch {
    // Reading a usable Admin Access value should not depend on best-effort key migration.
  }
}

export function readAdminSecretStorage(): string {
  if (typeof window === "undefined") return "";
  const current = window.localStorage.getItem(ADMIN_SECRET_STORAGE_KEY)?.trim() ?? "";
  if (current) {
    tryWriteAdminSecretStorage(() => window.localStorage.removeItem(LEGACY_ADMIN_SECRET_STORAGE_KEY));
    return current;
  }

  const legacy = window.localStorage.getItem(LEGACY_ADMIN_SECRET_STORAGE_KEY)?.trim() ?? "";
  if (!legacy) return "";

  tryWriteAdminSecretStorage(() => {
    window.localStorage.setItem(ADMIN_SECRET_STORAGE_KEY, legacy);
    window.localStorage.removeItem(LEGACY_ADMIN_SECRET_STORAGE_KEY);
  });
  return legacy;
}

export function writeAdminSecretStorage(secret: string): void {
  if (typeof window === "undefined") return;
  const trimmed = secret.trim();
  if (trimmed) {
    window.localStorage.setItem(ADMIN_SECRET_STORAGE_KEY, trimmed);
  } else {
    window.localStorage.removeItem(ADMIN_SECRET_STORAGE_KEY);
  }
  window.localStorage.removeItem(LEGACY_ADMIN_SECRET_STORAGE_KEY);
}

function adminSecretHeader(): HeadersInit {
  const secret = readAdminSecretStorage();
  return secret ? { "X-Admin-Secret": secret } : {};
}

function requestUsesLocalSidecar(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (readString(value.provider) === "sidecar") return true;
  if (isRecord(value.connection) && requestUsesLocalSidecar(value.connection)) return true;
  return (
    readString(value.id) === LOCAL_SIDECAR_CONNECTION_ID ||
    readString(value.connectionId) === LOCAL_SIDECAR_CONNECTION_ID ||
    readString(value.connection_id) === LOCAL_SIDECAR_CONNECTION_ID
  );
}

function remoteInvokeRequiresAdmin(command: string, args?: Record<string, unknown>): boolean {
  if (PRIVILEGED_REMOTE_COMMANDS.has(command)) return true;
  if (command === "tts_update_config") return true;
  if ((command === "storage_create" || command === "storage_update") && readString(args?.entity) === "connections") {
    return true;
  }
  if (command === "llm_complete") return requestUsesLocalSidecar(args?.request);
  if (command === "llm_embed" || command === "lorebook_vectorize") return requestUsesLocalSidecar(args?.body);
  if (command === "connection_test" || command === "connection_test_message" || command === "connection_models") {
    return readString(args?.id) === LOCAL_SIDECAR_CONNECTION_ID;
  }
  if (command === "llm_list_models") return readString(args?.connectionId) === LOCAL_SIDECAR_CONNECTION_ID;
  return false;
}

function remoteInvokeHeaders(target: RuntimeTarget, command: string, args?: Record<string, unknown>): HeadersInit {
  return remoteHeaders(target, {
    "content-type": "application/json",
    ...(remoteInvokeRequiresAdmin(command, args) ? adminSecretHeader() : {}),
  });
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isSupportedRemoteRuntime(value: unknown): boolean {
  return typeof value === "string" && REMOTE_RUNTIME_MARKERS.has(value);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

type RemoteFiniteRequestOptions = {
  signal?: AbortSignal;
  timeoutMs?: number | null;
};

function createRemoteRequestDeadline(options: RemoteFiniteRequestOptions = {}) {
  const controller = new AbortController();
  const timeoutMs =
    options.timeoutMs === null ? null : Math.max(1, options.timeoutMs ?? REMOTE_FINITE_REQUEST_TIMEOUT_MS);
  let timedOut = false;
  const abortFromCaller = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) {
    abortFromCaller();
  } else {
    options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timeout =
    timeoutMs === null
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort(new DOMException("Remote runtime request timed out.", "TimeoutError"));
        }, timeoutMs);
  return {
    signal: controller.signal,
    didTimeOut: () => timedOut,
    timedOutAfterMs: () => (timedOut ? timeoutMs : null),
    didCallerAbort: () => options.signal?.aborted === true && !timedOut,
    dispose: () => {
      if (timeout !== undefined) clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

function remoteTimeoutError(timeoutMs: number): ApiError {
  const seconds = Math.ceil(timeoutMs / 1000);
  return new ApiError(
    `The De-Koi server didn't answer within ${seconds} seconds. Check that it's running and reachable, then try again.`,
    504,
    {
      code: "remote_runtime_timeout",
      timeoutMs,
    },
  );
}

const REMOTE_RUNTIME_UNREACHABLE_MESSAGE = `Can't reach the De-Koi server. Check that it's running and that ${SERVER_ADDRESS_SETTING} is right, then try again.`;

/** The server could not be reached at all; a caller that resumes after dropped connections may retry it. */
export function isRemoteRuntimeUnreachable(error: unknown): boolean {
  return error instanceof ApiError && isRecord(error.details) && error.details.code === "remote_runtime_unreachable";
}

/** `fetch` to the De-Koi server, reporting a failed connection as an unreachable server instead of a bare TypeError. */
export async function fetchRemoteRuntime(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted || isAbortError(error)) throw error;
    throw remoteNetworkError(error);
  }
}

function unexpectedRemoteReplyError(): ApiError {
  return new ApiError(
    "The De-Koi server sent an unexpected reply. Try again; if it keeps happening, update and restart the server.",
    502,
  );
}

function remoteNetworkError(error: unknown, details: Record<string, unknown> = {}): ApiError {
  if (error instanceof ApiError) return error;
  const message = error instanceof Error ? error.message : String(error ?? "Unknown network error");
  return new ApiError(REMOTE_RUNTIME_UNREACHABLE_MESSAGE, 503, {
    code: "remote_runtime_unreachable",
    ...details,
    cause: error,
    causeMessage: message,
  });
}

export async function checkRemoteRuntimeHealth(
  rawUrl: string,
  options: RemoteFiniteRequestOptions = {},
): Promise<RemoteRuntimeHealthCheck> {
  if (!rawUrl.trim()) {
    return unconfiguredRemoteRuntimeHealth();
  }

  let target: RuntimeTarget | null;
  try {
    target = normalizeRemoteRuntimeUrl(rawUrl);
  } catch {
    return {
      status: "invalid",
      message: `${SERVER_ADDRESS_SETTING} isn't a valid address. Enter a full address like http://pi:7860.`,
    };
  }

  if (!target) {
    return unconfiguredRemoteRuntimeHealth();
  }

  const deadline = createRemoteRequestDeadline(options);
  try {
    const response = await fetch(
      `${target.baseUrl}/health?probe=1`,
      remoteFetchInit({
        method: "GET",
        headers: remoteHeaders(target, { accept: "application/json" }),
        signal: deadline.signal,
      }),
    );

    if (!response.ok) {
      const nextStep = serverStatusNextStep(response.status);
      return {
        status: "unreachable",
        message: `The De-Koi server answered with HTTP ${response.status}.${nextStep ? ` ${nextStep}` : ""}`,
      };
    }

    let body: RemoteRuntimeHealthPayload | null = null;
    try {
      body = (await response.json()) as RemoteRuntimeHealthPayload;
    } catch (error) {
      if (deadline.didTimeOut() || deadline.didCallerAbort()) throw error;
    }
    if (!body || typeof body !== "object" || body.ok !== true || !isSupportedRemoteRuntime(body.runtime)) {
      return {
        status: "unreachable",
        message: `That address didn't answer like a De-Koi server. Check ${SERVER_ADDRESS_SETTING}, and update the server if it's old.`,
      };
    }

    if (body.writable !== true) {
      return {
        status: "not-writable",
        message:
          "The De-Koi server is running, but it can't save data. Check that its data folder (DE_KOI_DATA_DIR) is writable, then restart it.",
        health: body,
      };
    }

    const invokeReady = await fetch(
      `${target.baseUrl}/api/invoke`,
      remoteFetchInit({
        method: "POST",
        headers: remoteHeaders(target, { "content-type": "application/json" }),
        body: JSON.stringify({
          command: "storage_list",
          args: {
            entity: "chats",
            options: { fields: ["id"], limit: 1 },
          },
        }),
        signal: deadline.signal,
      }),
    );

    if (!invokeReady.ok) {
      if (invokeReady.status === 429) {
        return {
          status: "ok",
          message:
            "The De-Koi server is online, but it's getting too many requests from this device right now. Wait a minute before trying again.",
          health: body,
        };
      }
      return {
        status: "unreachable",
        message: `The De-Koi server is online, but it rejected a test request (HTTP ${invokeReady.status}). ${
          serverStatusNextStep(invokeReady.status) ?? "Update and restart the server, then refresh this page."
        }`,
        health: body,
      };
    }

    return {
      status: "ok",
      message: "Remote runtime is online and storage is writable.",
      health: body,
    };
  } catch (error) {
    const timedOutAfterMs = deadline.timedOutAfterMs();
    if (timedOutAfterMs !== null) throw remoteTimeoutError(timedOutAfterMs);
    if (deadline.didCallerAbort() || isAbortError(error)) throw error;
    return { status: "unreachable", message: REMOTE_RUNTIME_UNREACHABLE_MESSAGE };
  } finally {
    deadline.dispose();
  }
}

const REMOTE_ERROR_BODY_PREVIEW_CHARS = 500;

function retryAfterDetails(
  retryAfterMs: number | null,
  details?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const base = details ?? {};
  if (retryAfterMs === null) return Object.keys(base).length ? base : undefined;
  return { ...base, retryAfterMs };
}

function summarizeRemoteErrorText(text: string): string | null {
  const normalized = text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;
  return normalized.length > REMOTE_ERROR_BODY_PREVIEW_CHARS
    ? normalized.slice(0, REMOTE_ERROR_BODY_PREVIEW_CHARS) + "..."
    : normalized;
}

/**
 * The De-Koi server's own refusals (rate limit, Admin Access, untrusted page address, missing login) carry codes;
 * its messages are written for whoever runs the server, so say what this user can do instead.
 */
function serverRefusalMessage(code: string, rawMessage: string, retryAfterMs: number | null): string | null {
  switch (code) {
    case "rate_limited": {
      const wait = retryAfterMs ? `${Math.max(1, Math.ceil(retryAfterMs / 1000))} seconds` : "a minute";
      return `The De-Koi server is getting too many requests from this device. Wait ${wait} and try again.`;
    }
    case "request_body_too_large":
      return "That's too large for the De-Koi server to accept. Try a smaller file.";
    case "admin_access_required":
      return rawMessage.includes("ADMIN_SECRET")
        ? `This needs Admin Access, but the De-Koi server has no ADMIN_SECRET set. Set ADMIN_SECRET on the server and restart it, then enter the same secret in ${ADMIN_ACCESS_SETTING}.`
        : `This needs Admin Access. Enter the server's ADMIN_SECRET in ${ADMIN_ACCESS_SETTING}.`;
    case "admin_access_invalid":
      return `The Admin Access secret doesn't match the server's ADMIN_SECRET. Re-enter it in ${ADMIN_ACCESS_SETTING}.`;
    case "csrf_origin_not_trusted":
    case "csrf_referer_not_trusted":
    case "csrf_cross_site": {
      const origin = typeof window === "undefined" ? "this page's address" : window.location.origin;
      return `The De-Koi server doesn't accept requests from ${origin}. Add it to CORS_ORIGINS and CSRF_TRUSTED_ORIGINS on the server, then restart it.`;
    }
    case "remote_auth_required":
      return "The De-Koi server won't accept remote connections until it has a login. Set BASIC_AUTH_USER and BASIC_AUTH_PASS (or IP_ALLOWLIST) on the server, then restart it.";
    default:
      return null;
  }
}

export async function readRemoteError(response: Response): Promise<ApiError> {
  const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
  try {
    const body = await response.clone().json();
    const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const rawMessage =
      typeof record.message === "string"
        ? record.message
        : typeof record.error === "string"
          ? record.error
          : `The De-Koi server answered with HTTP ${response.status}.`;
    const code = typeof record.code === "string" ? record.code : "";
    const message = /Unsupported storage (?:entity|enity):?\s*deki-sessions/i.test(rawMessage)
      ? "This De-Koi server is older than the web app and cannot store Deki sessions. Update and restart the server, then refresh this page."
      : (serverRefusalMessage(code, rawMessage, retryAfterMs) ?? rawMessage);
    return new ApiError(message, response.status, retryAfterMs === null ? record : { ...record, retryAfterMs });
  } catch {
    // No JSON: usually a proxy (nginx, Tailscale) answering because the server behind it is down.
    const body = summarizeRemoteErrorText(await response.text().catch(() => ""));
    const nextStep = serverStatusNextStep(response.status);
    const message = `The De-Koi server answered with HTTP ${response.status}.${nextStep ? ` ${nextStep}` : ""}`;
    return new ApiError(
      body ? `${message} Details: ${body}` : message,
      response.status,
      // The message is app copy naming the fix, so screens may show it as is (see toUserMessage).
      retryAfterDetails(retryAfterMs, { code: "remote_runtime_http_error", ...(body ? { body } : {}) }),
    );
  }
}

function normalizeRemoteLlmChunk(event: LlmChunk): LlmChunk {
  const record = event as LlmChunk & { error?: unknown; message?: unknown; code?: unknown };
  const data = isRecord(event.data) ? event.data : {};
  // The server sends an error's code beside `data` (which holds provider details); the engine reads
  // `data.code`, the same place the embedded runtime puts it.
  if (event.type === "error" && typeof record.code === "string" && data.code === undefined) {
    event = { ...event, data: { ...data, code: record.code } };
  }
  const text =
    typeof event.text === "string"
      ? event.text
      : typeof event.data === "string"
        ? event.data
        : typeof record.message === "string"
          ? record.message
          : typeof record.error === "string"
            ? record.error
            : typeof data.message === "string"
              ? data.message
              : typeof data.error === "string"
                ? data.error
                : undefined;
  return text === undefined ? event : { ...event, text };
}

export async function invokeRemote<T>(
  command: string,
  args?: Record<string, unknown>,
  options: RemoteFiniteRequestOptions = {},
): Promise<T> {
  const target = remoteRuntimeTarget();
  if (!target) throw remoteRuntimeNotConfiguredError();
  const body = JSON.stringify({ command, args: args ?? null });
  const deadline = createRemoteRequestDeadline(options);
  try {
    const response = await fetch(
      `${target.baseUrl}/api/invoke`,
      remoteFetchInit({
        method: "POST",
        headers: remoteInvokeHeaders(target, command, args),
        body,
        signal: deadline.signal,
      }),
    );
    if (!response.ok) throw await readRemoteError(response);
    return (await response.json()) as T;
  } catch (error) {
    const timedOutAfterMs = deadline.timedOutAfterMs();
    if (timedOutAfterMs !== null) throw remoteTimeoutError(timedOutAfterMs);
    if (deadline.didCallerAbort() || isAbortError(error)) throw error;
    throw remoteNetworkError(error);
  } finally {
    deadline.dispose();
  }
}

export async function* streamRemoteJsonEvents(
  path: string,
  body: unknown,
  options: { signal?: AbortSignal; privileged?: boolean } = {},
): AsyncGenerator<{ type: string; data: unknown }> {
  const target = remoteRuntimeTarget();
  if (!target) throw remoteRuntimeNotConfiguredError();
  const response = await fetchRemoteRuntime(
    `${target.baseUrl}${path}`,
    remoteFetchInit({
      method: "POST",
      headers: remoteHeaders(target, {
        "content-type": "application/json",
        accept: "text/event-stream",
        ...(options.privileged ? adminSecretHeader() : {}),
      }),
      body: JSON.stringify(body ?? null),
      signal: options.signal,
    }),
  );
  if (!response.ok) throw await readRemoteError(response);
  if (!response.body) throw unexpectedRemoteReplyError();

  for await (const data of readSseEventData(response.body)) {
    yield parseRemoteJsonEvent(data);
  }
}

export async function* streamRemoteFormEvents(
  path: string,
  body: FormData,
  options: { signal?: AbortSignal; privileged?: boolean } = {},
): AsyncGenerator<{ type: string; data: unknown }> {
  const target = remoteRuntimeTarget();
  if (!target) throw remoteRuntimeNotConfiguredError();
  const response = await fetchRemoteRuntime(
    `${target.baseUrl}${path}`,
    remoteFetchInit({
      method: "POST",
      headers: remoteHeaders(target, {
        accept: "text/event-stream",
        ...(options.privileged ? adminSecretHeader() : {}),
      }),
      body,
      signal: options.signal,
    }),
  );
  if (!response.ok) throw await readRemoteError(response);
  if (!response.body) throw unexpectedRemoteReplyError();

  for await (const data of readSseEventData(response.body)) {
    yield parseRemoteJsonEvent(data);
  }
}

async function* readSseEventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseData(buffer);
      buffer = parsed.rest;
      for (const data of parsed.events) {
        yield data;
      }
    }
    const finalParsed = parseSseData(`${buffer}\n\n`);
    for (const data of finalParsed.events) {
      yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseRemoteJsonEvent(data: string): { type: string; data: unknown } {
  const event = JSON.parse(data) as { type?: unknown; data?: unknown; text?: unknown };
  const type = typeof event.type === "string" ? event.type : "message";
  if (type === "error") {
    const errorData = isRecord(event.data) ? event.data : {};
    const code = readString(errorData.code);
    throw new ApiError(
      readString(errorData.message) ||
        readString(errorData.error) ||
        "The De-Koi server stopped this task without saying why. Try again.",
      500,
      code ? { ...event, code } : event,
    );
  }
  return { type, data: "data" in event ? event.data : "text" in event ? event.text : event };
}

function parseSseData(buffer: string): { events: string[]; rest: string } {
  const events: string[] = [];
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    const data = part
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data) events.push(data);
  }
  return { events, rest };
}

export async function* streamRemoteLlm(
  streamId: string,
  request: LlmRequest,
  target: RuntimeTarget,
  signal?: AbortSignal,
): AsyncGenerator<LlmChunk> {
  const response = await fetchRemoteRuntime(
    `${target.baseUrl}/api/llm/stream`,
    remoteFetchInit({
      method: "POST",
      headers: remoteHeaders(target, {
        "content-type": "application/json",
        accept: "text/event-stream",
        ...(requestUsesLocalSidecar(request) ? adminSecretHeader() : {}),
      }),
      body: JSON.stringify({ streamId, request }),
      signal,
    }),
  );
  if (!response.ok) throw await readRemoteError(response);
  if (!response.body) throw unexpectedRemoteReplyError();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEventReceived = false;
  let partialOutput = false;
  try {
    while (true) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const idleTimeout = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(
            new ApiError(
              `The De-Koi server sent nothing for ${Math.round(REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS / 60_000)} minutes, so the reply was stopped. Retry; if it keeps happening, check the server and its model connection.`,
              504,
              {
                code: "remote_runtime_stream_timeout",
                timeoutMs: REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS,
                partialOutput,
              },
            ),
          );
        }, REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS);
      });
      let next: ReadableStreamReadResult<Uint8Array>;
      try {
        next = await Promise.race([reader.read(), idleTimeout]);
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
      }
      const { done, value } = next;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseData(buffer);
      buffer = parsed.rest;
      for (const data of parsed.events) {
        const event = normalizeRemoteLlmChunk(JSON.parse(data) as LlmChunk);
        if (event.type === "done" || event.type === "error") terminalEventReceived = true;
        if ((event.type === "token" || event.type === "thinking") && event.text?.trim()) partialOutput = true;
        yield event;
        if (event.type === "error") return;
      }
    }
    if (!terminalEventReceived) {
      throw new ApiError("The connection to the De-Koi server dropped before the reply finished. Retry.", 502, {
        code: "llm_stream_incomplete",
        partialOutput,
      });
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    if (error instanceof ApiError || isAbortError(error) || signal?.aborted) throw error;
    throw remoteNetworkError(error, { partialOutput });
  } finally {
    reader.releaseLock();
  }
}

export async function cancelRemoteLlmStream(
  streamId: string,
  target: RuntimeTarget | null,
  options: { keepalive?: boolean } = {},
): Promise<void> {
  if (!target) return;
  await ignoreLlmStreamCancelFailure(
    "remote",
    streamId,
    (async () => {
      const response = await fetch(
        `${target.baseUrl}/api/llm/stream/${encodeURIComponent(streamId)}/cancel`,
        remoteFetchInit({
          method: "POST",
          headers: remoteHeaders(target),
          ...(options.keepalive === undefined ? {} : { keepalive: options.keepalive }),
        }),
      );
      if (!response.ok) throw await readRemoteError(response);
    })(),
  );
}
