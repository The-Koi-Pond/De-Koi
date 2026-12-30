import { invokeTauri } from "./tauri-client";

export function botBrowserPath(path: string): string {
  const withoutLeadingSlashes = path.replace(/^\/+/, "");
  const suffix = withoutLeadingSlashes.replace(/^bot-browser\/+/i, "");
  return `/bot-browser/${suffix}`;
}

export const botBrowserCommandApi = {
  get: <T = unknown>(path: string) => invokeTauri<T>("bot_browser_get", { path: botBrowserPath(path) }),
  post: <T = unknown>(path: string, body?: unknown) =>
    invokeTauri<T>("bot_browser_post", { path: botBrowserPath(path), body: body ?? null }),
};
