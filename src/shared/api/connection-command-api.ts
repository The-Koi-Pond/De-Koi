import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { invokeTauri } from "./tauri-client";

export type OpenRouterLoginMode = "callback" | "code";

export interface OpenRouterLoginStart {
  loginId: string;
  authUrl: string;
  mode: OpenRouterLoginMode;
  expiresInMs: number;
}

export type OpenRouterLoginStatus =
  | { status: "waiting"; connectionId: string }
  | { status: "done"; connectionId: string }
  | { status: "failed"; message: string; connectionId?: string };

export interface GoogleAiPlanAuthStatus {
  connected: boolean;
  email?: string | null;
  notice?: string | null;
}

export interface GoogleAiPlanLoginStart {
  loginId: string;
  authUrl: string;
  mode: "callback" | "code";
  expiresInMs?: number;
}

export type GoogleAiPlanLoginStatus = { status: "waiting" } | { status: "done" } | { status: "failed"; error: string };

export const connectionCommandApi = {
  reorderFolders: <T = unknown>(orderedIds: string[]) => invokeTauri<T>("connection_folder_reorder", { orderedIds }),

  move: <T = unknown>(connectionId: string, folderId: string | null) =>
    invokeTauri<T>("connection_move", { connectionId, folderId }),

  test: <T = unknown>(id: string) => invokeTauri<T>("connection_test", { id }),

  testMessage: <T = unknown>(id: string) => invokeTauri<T>("connection_test_message", { id }),

  testImage: <T = unknown>(id: string) => invokeTauri<T>("connection_test_image", { id }, { timeoutMs: null }),

  diagnoseClaudeSubscription: <T = unknown>(id: string) =>
    invokeTauri<T>("connection_diagnose_claude_subscription", { id }),

  models: <T = unknown>(id: string) => invokeTauri<T>("connection_models", { id }),

  saveDefaultParameters: <T = unknown>(id: string, params: Record<string, unknown> | null) =>
    invokeTauri<T>("connection_save_default_parameters", { id, params }),

  uploadImage: <T = Record<string, unknown>>(id: string, image: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("connection_image_upload", {
        id,
        body: filename ? { image, filename } : { image },
      }),
      "entity-image",
    ),

  openRouterLoginStart: (id: string) => invokeTauri<OpenRouterLoginStart>("connection_openrouter_login_start", { id }),

  openRouterLoginStatus: (loginId: string) =>
    invokeTauri<OpenRouterLoginStatus>("connection_openrouter_login_status", { loginId }),

  openRouterLoginFinish: <T = unknown>(loginId: string, code: string) =>
    invokeTauri<T>("connection_openrouter_login_finish", { loginId, code }),

  googleAiPlanAuthStatus: () => invokeTauri<GoogleAiPlanAuthStatus>("google_ai_plan_auth_status"),

  googleAiPlanLoginStart: () => invokeTauri<GoogleAiPlanLoginStart>("google_ai_plan_login_start"),

  googleAiPlanLoginStatus: (loginId: string) =>
    invokeTauri<GoogleAiPlanLoginStatus>("google_ai_plan_login_status", { loginId }),

  googleAiPlanLoginFinish: <T = unknown>(loginId: string, code: string) =>
    invokeTauri<T>("google_ai_plan_login_finish", { loginId, code }),

  googleAiPlanDisconnect: <T = unknown>() => invokeTauri<T>("google_ai_plan_disconnect"),
};
