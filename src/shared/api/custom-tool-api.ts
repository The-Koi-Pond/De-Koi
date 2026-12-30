import { invokeTauri } from "./tauri-client";

export const customToolApi = {
  capabilities: <T = Record<string, unknown>>() => invokeTauri<T>("custom_tool_capabilities"),
  execute: <T = unknown>(body: Record<string, unknown>) => invokeTauri<T>("custom_tool_execute", { body }),
};
