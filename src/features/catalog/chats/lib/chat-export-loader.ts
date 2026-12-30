import type { StorageGateway } from "../../../../engine/capabilities/storage";
import type { Chat, Message } from "../../../../engine/contracts/types/chat";
import { isRecord } from "../../../../engine/shared/value-readers";
import { normalizeChatCharacterIds } from "../../../../shared/lib/chat-display";
import type { ChatExportNames } from "./chat-transcript-export";

export interface LoadedChatExport {
  chat: Chat;
  messages: Message[];
  names: ChatExportNames;
}

function extractCharacterName(row: unknown): string {
  if (!isRecord(row)) return "";
  if (isRecord(row.data) && typeof row.data.name === "string" && row.data.name.trim()) {
    return row.data.name.trim();
  }
  if (typeof row.data === "string") {
    try {
      const parsed = JSON.parse(row.data) as unknown;
      if (isRecord(parsed) && typeof parsed.name === "string" && parsed.name.trim()) {
        return parsed.name.trim();
      }
    } catch {
      // Ignore invalid JSON string payloads.
    }
  }
  return typeof row.name === "string" ? row.name.trim() : "";
}

function extractPersonaName(row: unknown): string {
  if (!isRecord(row)) return "";
  return typeof row.name === "string" ? row.name.trim() : "";
}

export async function listChatIdsForExport(storage: Pick<StorageGateway, "list">): Promise<string[]> {
  const rows = await storage.list<{ id?: unknown }>("chats", {
    fields: ["id"],
    filters: { ownerChatId: null },
  });
  return rows.map((row) => (typeof row?.id === "string" ? row.id.trim() : "")).filter((id) => id.length > 0);
}

export async function loadChatsForExport(
  storage: Pick<StorageGateway, "get" | "listChatMessages">,
  chatIds: readonly string[],
  concurrency = 4,
): Promise<LoadedChatExport[]> {
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of chatIds) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }

  if (uniqueIds.length === 0) {
    throw new Error("Choose at least one chat to export.");
  }

  const characterNameCache = new Map<string, Promise<string>>();
  const personaNameCache = new Map<string, Promise<string>>();

  const loadCharacterName = (id: string): Promise<string> => {
    const cached = characterNameCache.get(id);
    if (cached) return cached;
    const request = storage
      .get<unknown>("characters", id)
      .then(extractCharacterName)
      .catch(() => "");
    characterNameCache.set(id, request);
    return request;
  };

  const loadPersonaName = (id: string): Promise<string> => {
    const cached = personaNameCache.get(id);
    if (cached) return cached;
    const request = storage
      .get<unknown>("personas", id)
      .then(extractPersonaName)
      .catch(() => "");
    personaNameCache.set(id, request);
    return request;
  };

  const results = new Array<LoadedChatExport>(uniqueIds.length);
  const workerCount = Math.max(1, Math.min(Math.floor(concurrency) || 1, uniqueIds.length));
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < uniqueIds.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const chatId = uniqueIds[currentIndex]!;
      const chat = await storage.get<Chat>("chats", chatId);
      if (!chat) {
        throw new Error("Chat was not found.");
      }
      const messages = await storage.listChatMessages<Message>(chatId);

      const neededCharacterIds = Array.from(
        new Set([
          ...normalizeChatCharacterIds(chat.characterIds),
          ...messages
            .map((message) => (typeof message.characterId === "string" ? message.characterId.trim() : ""))
            .filter(Boolean),
        ]),
      );

      const characters: Record<string, string> = {};
      for (const characterId of neededCharacterIds) {
        const name = await loadCharacterName(characterId);
        if (name) characters[characterId] = name;
      }

      const personaId = typeof chat.personaId === "string" ? chat.personaId.trim() : "";
      const userName = personaId ? await loadPersonaName(personaId) : "";

      results[currentIndex] = {
        chat,
        messages,
        names: {
          characters,
          ...(userName ? { user: userName } : {}),
        },
      };
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
