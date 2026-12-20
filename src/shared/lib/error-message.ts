const USER_ERROR_MESSAGES = {
  applyDekiAction: "Deki-senpai couldn't apply that action. Try again.",
  catalogRefreshAfterDekiAction:
    "The action was applied, but De-Koi couldn't refresh the catalog. Refresh the page before checking the result.",
  characterWebResearchRetry: "Web research couldn't continue. The approval is still here; try again.",
  checkUpdates: "Couldn't check for updates. Check your connection and try again.",
  coreModuleLoad: "Couldn't load core module settings. Open De-Koi in the desktop app and try again.",
  coreModuleToggle: "Couldn't update that module. Try again.",
  createBackup: "Couldn't create a backup. Check available disk space and try again.",
  createDekiChat: "Deki-senpai couldn't start a new chat. Try again.",
  deleteBackup: "Couldn't delete that backup. Try again.",
  deleteChatFile: "Couldn't delete that chat file. Try again.",
  dekiHistoryLoad: "Deki-senpai couldn't load chat history. Try again.",
  dekiPreferencesLoad: "Deki-senpai couldn't load preferences. Try again.",
  dekiPreferencesSave: "Deki-senpai couldn't save preferences. Try again.",
  dekiApprovalRecord:
    "Your decision went through, but this chat couldn't save the outcome. Reopen the chat to see the current state.",
  dekiRetry: "Deki-senpai couldn't retry that message. Your chat is unchanged. Try again.",
  dekiStop: "Couldn't stop Deki-senpai. It will finish on its own.",
  dekiSend: "Deki-senpai couldn't send that. Your draft is still here. Try again.",
  downloadBackup: "Couldn't download that backup. Try again.",
  exportProfile: "Couldn't export that profile. Choose a location and try again.",
  featuredCardsSave:
    "Couldn't save featured cards. Your selection is still shown here, but it may not stick. Try again.",
  gameStart: "Couldn't start the game. Your setup is still here. Try again.",
  importChat: "Couldn't import that chat file. Pick another file or try again.",
  importSettings: "Couldn't import that file. Pick a supported De-Koi export and try again.",
  loadSecretPlotMemory: "Couldn't load Secret Plot memory. Try again.",
  lorebookScan: "Couldn't scan lorebook entries. Try again.",
  openUpdate: "Couldn't open the update. Check your connection and try again.",
  refreshApp: "Couldn't refresh De-Koi. Save your work, then try again.",
  roleplayStateClear:
    "De-Koi couldn't save that reset. Your session may still have the old state. Try clearing it again.",
  sceneRetry: "Scene analysis couldn't be retried. Your scene is unchanged. Try again.",
  secretPlotReroll: "Secret Plot reroll failed. Your previous plot state is still saved. Try again.",
  speechRecognition: "Couldn't use the microphone. Check microphone permission and try again.",
  trackerRerun: "Tracker rerun failed. Your tracker state is unchanged. Try again.",
  translateDraft: "Couldn't translate this draft. Check the translation connection and try again.",
  translateMessage: "Couldn't translate this message. Check the translation connection and try again.",
  worldTick: "Couldn't update the world state. Your current scene is unchanged. Try again.",
} as const;

export type UserErrorContext = keyof typeof USER_ERROR_MESSAGES;

type UserMessageOptions = {
  fallback?: string;
};

// Error codes whose messages are already written for the person using De-Koi and name the fix: model provider
// failures (worded in src-tauri/crates/llm/src/provider_errors.rs) and De-Koi server problems (worded in
// src/shared/api/remote-runtime.ts), engine errors marked `user_facing` because their text is user copy, and
// helper-model route errors (`route_unavailable`, src/engine/generation/model-routing.ts), which name the fix, and
// "Log in with OpenRouter" errors (`openrouter_login_*`, src-tauri/src/commands/storage/openrouter_login.rs), and
// Music Player Spotify errors (`music_spotify_*`, src-tauri/src/commands/storage/integrations/music_spotify).
// Other providers' "*_provider_error" / "*_network_error" messages carry the
// provider's own explanation, which beats generic copy.
const USER_WORDED_ERROR_CODE =
  /^(llm_|models_|openai_chatgpt_|claude_subscription_|google_ai_plan_|remote_runtime_|admin_access_|csrf_|openrouter_login_|music_spotify_)|^(user_facing|route_unavailable|invalid_image|rate_limited|remote_auth_required|request_body_too_large)$|_(provider|network)_error$/;

function readCode(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

/** The error's own message when it is already user copy with a next step; otherwise null. */
function userWordedMessage(error: unknown): string | null {
  if (!(error instanceof Error) || !error.message.trim()) return null;
  // An outdated server is not fixed by trying again; its message (fixed app
  // copy, never server text) says to update. Matched by name so this lower
  // layer does not import the API that throws it.
  if (error.name === "OutdatedServerError") return error.message;
  const code = readCode(error) || readCode((error as { details?: unknown }).details);
  return USER_WORDED_ERROR_CODE.test(code) ? error.message : null;
}

export function toUserMessage(error: unknown, context?: UserErrorContext | UserMessageOptions): string {
  const worded = userWordedMessage(error);
  if (worded) return worded;
  if (typeof context === "string") return USER_ERROR_MESSAGES[context];
  return context?.fallback ?? "Something didn't work. Try again.";
}

export function getErrorMessage(error: unknown, fallback: string): string {
  return toUserMessage(error, { fallback });
}
