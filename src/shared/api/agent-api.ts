import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { invokeTauri } from "./tauri-client";

export interface AgentCadenceStatus {
  agentType: string;
  chatId?: string;
  runInterval?: number;
  turnsSinceLastRun?: number;
  nextRunIn?: number;
  shouldRun?: boolean;
  [key: string]: unknown;
}

export interface AgentMemoryResponse {
  agentType?: string;
  chatId?: string;
  memory?: Record<string, unknown>;
  [key: string]: unknown;
}

export const agentApi = {
  patchByType: <T = Record<string, unknown>>(agentType: string, patch: Record<string, unknown>) =>
    invokeTauri<T>("agent_patch_by_type", { agentType, patch }),

  toggleByType: <T = Record<string, unknown>>(agentType: string) =>
    invokeTauri<T>("agent_toggle_by_type", { agentType }),

  cadenceStatus: (agentType: string, chatId: string) =>
    invokeTauri<AgentCadenceStatus>("agent_cadence_status", { agentType, chatId }),

  getMemory: (agentType: string, chatId: string) =>
    invokeTauri<AgentMemoryResponse>("agent_memory_get", { agentType, chatId }),

  patchMemory: (agentType: string, chatId: string, patch: Record<string, unknown>) =>
    invokeTauri<AgentMemoryResponse>("agent_memory_patch", { agentType, chatId, patch }),

  clearMemory: (agentType: string, chatId: string) =>
    invokeTauri<Record<string, unknown>>("agent_memory_clear", { agentType, chatId }),

  clearRunsForChat: (chatId: string) => invokeTauri<Record<string, unknown>>("agent_runs_clear_for_chat", { chatId }),

  listRunsForChat: <T = Record<string, unknown>>(chatId: string) =>
    invokeTauri<T[]>("agent_runs_list_for_chat", { chatId }),

  clearEchoMessages: (chatId: string) => invokeTauri<Record<string, unknown>>("agent_echo_messages_clear", { chatId }),

  uploadImage: <T = Record<string, unknown>>(id: string, image: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("agent_image_upload", {
        id,
        body: filename ? { image, filename } : { image },
      }),
      "entity-image",
    ),

  uploadImageByType: <T = Record<string, unknown>>(agentType: string, image: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("agent_type_image_upload", {
        agentType,
        body: filename ? { image, filename } : { image },
      }),
      "entity-image",
    ),
};
