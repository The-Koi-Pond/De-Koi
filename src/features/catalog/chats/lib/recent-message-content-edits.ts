const RECENT_EDIT_TTL_MS = 5 * 60 * 1000;

interface RecentMessageEditEntry {
  chatId: string;
  messageId: string;
  content: string;
  activeSwipeIndex: number | null;
  updatedAt: number;
}

const recentEdits = new Map<string, RecentMessageEditEntry>();

function editKey(chatId: string, messageId: string): string {
  return `${chatId}\u0000${messageId}`;
}

function pruneExpired(now = Date.now()): void {
  for (const [key, entry] of recentEdits) {
    if (now - entry.updatedAt > RECENT_EDIT_TTL_MS) {
      recentEdits.delete(key);
    }
  }
}

export function rememberRecentMessageContentEdit(
  chatId: string,
  messageId: string,
  content: string,
  activeSwipeIndex?: number | null,
): void {
  const now = Date.now();
  pruneExpired(now);
  recentEdits.set(editKey(chatId, messageId), {
    chatId,
    messageId,
    content,
    activeSwipeIndex:
      typeof activeSwipeIndex === "number" && Number.isFinite(activeSwipeIndex) ? activeSwipeIndex : null,
    updatedAt: now,
  });
}

export function forgetRecentMessageContentEdit(chatId: string, messageId: string): void {
  recentEdits.delete(editKey(chatId, messageId));
}

export function preserveRecentMessageContentEdit<
  T extends { id?: unknown; content?: unknown; activeSwipeIndex?: unknown },
>(chatId: string, message: T): T {
  pruneExpired();
  const messageId = typeof message?.id === "string" ? message.id : "";
  if (!messageId) return message;

  const entry = recentEdits.get(editKey(chatId, messageId));
  if (!entry || entry.chatId !== chatId) return message;

  const messageSwipeIndex = typeof message.activeSwipeIndex === "number" ? message.activeSwipeIndex : 0;
  if (entry.activeSwipeIndex !== null && entry.activeSwipeIndex !== messageSwipeIndex) {
    return message;
  }

  if (message.content === entry.content) return message;
  return { ...message, content: entry.content };
}
