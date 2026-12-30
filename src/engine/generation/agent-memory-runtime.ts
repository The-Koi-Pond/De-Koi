import type { StorageGateway } from "../capabilities/storage";
import { isRecord, readString, type JsonRecord } from "./runtime-records";

export async function loadAgentMemory(
  storage: StorageGateway,
  agentId: string,
  chatId: string,
): Promise<Record<string, unknown>> {
  const rows = await storage.list<JsonRecord>("agent-memory", {
    filters: { agentConfigId: agentId, chatId },
  });
  const memory: Record<string, unknown> = {};
  for (const row of rows) {
    if (!isRecord(row)) continue;
    if (readString(row.agentConfigId) !== agentId || readString(row.chatId) !== chatId) continue;
    const key = readString(row.key).trim();
    if (!key) continue;
    const rawValue = row.value;
    if (typeof rawValue === "string") {
      try {
        memory[key] = JSON.parse(rawValue);
      } catch {
        memory[key] = rawValue;
      }
    } else {
      memory[key] = rawValue;
    }
  }
  return memory;
}
