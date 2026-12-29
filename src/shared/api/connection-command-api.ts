import { invokeTauri } from "./tauri-client";
import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";

/** How a started OpenRouter login finishes: the browser comes back on its own, or the user pastes a code. */
export type OpenRouterLoginMode = "callback" | "code";

export type OpenRouterLoginStart = {
  loginId: string;
  authUrl: string;
  mode: OpenRouterLoginMode;
  expiresInMs: number;
};

export type OpenRouterLoginStatus =
  | { status: "waiting"; connectionId: string }
  | { status: "done"; connectionId: string }
  | { status: "failed"; connectionId?: string; message: string };

export type GoogleAiPlanAuthStatus = {
  connected: boolean;
  email?: string | null;
  notice?: string;
};

export type GoogleAiPlanLoginStart = {
  loginId: string;
  authUrl: string;
  mode: OpenRouterLoginMode;
  redirectUri: string;
  notice?: string;
};

export type GoogleAiPlanLoginStatus =
  { status: "waiting" } | { status: "done"; email?: string | null } | { status: "failed"; error: string };

export const connectionCommandApi = {
  test: <T = unknown>(id: string) => invokeTauri<T>("connection_test", { id }),
  testMessage: <T = unknown>(id: string) => invokeTauri<T>("connection_test_message", { id }, { timeoutMs: null }),
  testImage: <T = unknown>(id: string) => invokeTauri<T>("connection_test_image", { id }, { timeoutMs: null }),
  diagnoseClaudeSubscription: <T = unknown>(id: string) =>
    invokeTauri<T>("connection_diagnose_claude_subscription", { id }, { timeoutMs: null }),
  models: <T = unknown>(id: string) => invokeTauri<T>("connection_models", { id }),
  saveDefaultParameters: (id: string, params: Record<string, unknown> | null) =>
    invokeTauri("connection_save_default_parameters", { id, params }),
  uploadImage: <T = unknown>(id: string, image: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("connection_image_upload", { id, body: { image, filename } }),
      "entity-image",
    ),
  /** Starts "Log in with OpenRouter" for an OpenRouter connection. The key is saved server-side, never returned. */
  openRouterLoginStart: (id: string) => invokeTauri<OpenRouterLoginStart>("connection_openrouter_login_start", { id }),
  openRouterLoginStatus: (loginId: string) =>
    invokeTauri<OpenRouterLoginStatus>("connection_openrouter_login_status", { loginId }),
  /** Finishes a paste-a-code login with the code OpenRouter showed the user. */
  openRouterLoginFinish: (loginId: string, code: string) =>
    invokeTauri<{ status: "done"; connectionId: string }>("connection_openrouter_login_finish", { loginId, code }),
  googleAiPlanAuthStatus: () => invokeTauri<GoogleAiPlanAuthStatus>("google_ai_plan_auth_status"),
  googleAiPlanLoginStart: () => invokeTauri<GoogleAiPlanLoginStart>("google_ai_plan_login_start"),
  googleAiPlanLoginStatus: (loginId: string) =>
    invokeTauri<GoogleAiPlanLoginStatus>("google_ai_plan_login_status", { loginId }),
  googleAiPlanLoginFinish: (loginId: string, code: string) =>
    invokeTauri<{ status: "done"; email?: string | null }>("google_ai_plan_login_finish", { loginId, code }),
  googleAiPlanDisconnect: () => invokeTauri<{ connected: boolean }>("google_ai_plan_disconnect"),
  reorderFolders: <T = unknown>(orderedIds: string[]) => invokeTauri<T>("connection_folder_reorder", { orderedIds }),
  move: <T = unknown>(connectionId: string, folderId: string | null) =>
    invokeTauri<T>("connection_move", { connectionId, folderId }),
};
