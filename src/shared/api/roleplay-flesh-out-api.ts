import type { LlmGateway } from "../../engine/capabilities/llm";
import type { StorageGateway } from "../../engine/capabilities/storage";
import { fleshOutReply } from "../../engine/modes/roleplay/flesh-out/flesh-out-service";
import { llmApi } from "./llm-api";
import { storageApi } from "./storage-api";

export interface RoleplayFleshOutApi {
  fleshOut(chatId: string, sketch: string, signal?: AbortSignal): Promise<string>;
}

/** Runs the engine's Flesh it out on the active runtime's storage and model transport. */
function createRoleplayFleshOutApi(capabilities: { storage: StorageGateway; llm: LlmGateway }): RoleplayFleshOutApi {
  return {
    fleshOut: (chatId, sketch, signal) => fleshOutReply(capabilities, { chatId, sketch }, signal),
  };
}

export const roleplayFleshOutApi = createRoleplayFleshOutApi({ storage: storageApi, llm: llmApi });
