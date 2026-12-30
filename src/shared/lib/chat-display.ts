export interface ChatDisplaySource {
  name?: string | null;
  metadata?: unknown;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeChatCharacterIds(characterIds: unknown): string[] {
  let rawList: unknown[] = [];

  if (Array.isArray(characterIds)) {
    rawList = characterIds;
  } else if (typeof characterIds === "string") {
    const trimmed = characterIds.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        rawList = parsed;
      }
    } catch {
      return [];
    }
  } else {
    return [];
  }

  const normalized: string[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed) normalized.push(trimmed);
  }
  return normalized;
}

export function parseChatMetadata(metadata: unknown): Record<string, unknown> {
  if (typeof metadata === "string") {
    const trimmed = metadata.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isPlainRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isPlainRecord(metadata) ? metadata : {};
}

export function getChatDisplayName(chat: ChatDisplaySource | null | undefined, fallback = "Untitled Chat"): string {
  if (!chat) return fallback;
  const metadata = parseChatMetadata(chat.metadata);
  const branchName = typeof metadata.branchName === "string" ? metadata.branchName.trim() : "";
  if (branchName) return branchName;
  const name = typeof chat.name === "string" ? chat.name.trim() : "";
  return name || fallback;
}

export function getConnectedChatDisplayName(
  chat: ChatDisplaySource | null | undefined,
  fallback = "Connected Chat",
): string {
  if (!chat) return fallback;
  const displayName = getChatDisplayName(chat, "");
  if (displayName && displayName !== "New Branch") return displayName;
  const name = typeof chat.name === "string" ? chat.name.trim() : "";
  return name || displayName || fallback;
}
