import type { LlmGateway } from "../../engine/capabilities/llm";
import type { StorageGateway } from "../../engine/capabilities/storage";
import { askRoleplayCoach, type CoachNote } from "../../engine/modes/roleplay/coach/coach-service";
import { llmApi } from "./llm-api";
import { storageApi } from "./storage-api";

export interface RoleplayCoachApi {
  ask(chatId: string, input: { draft?: string; previous?: string | null }, signal?: AbortSignal): Promise<CoachNote>;
}

/** Runs the engine's scene coach on the active runtime's storage and model transport. */
function createRoleplayCoachApi(capabilities: { storage: StorageGateway; llm: LlmGateway }): RoleplayCoachApi {
  return {
    ask: (chatId, input, signal) => askRoleplayCoach(capabilities, { chatId, ...input }, signal),
  };
}

export const roleplayCoachApi = createRoleplayCoachApi({ storage: storageApi, llm: llmApi });
