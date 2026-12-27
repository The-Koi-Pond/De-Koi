import type { ChatFolder, ChatMode } from "../../../engine/contracts/types/chat";
import type { ChatListItem } from "../../../features/catalog/chats/sidebar";
import { normalizeChatCharacterIds, parseChatMetadata } from "../../../shared/lib/chat-display";
import type { ChatSidebarRecoveryActionId } from "../chat-sidebar-recovery";
import type { ChatSidebarSortOption } from "../chat-sidebar-rows";
import type { ChatSidebarTab } from "../ChatModeSwitch";

export const CHAT_DRAG_MIME = "application/x-de-koi-chat-id";
export const FOLDER_DRAG_MIME = "application/x-de-koi-folder-id";

export const CHAT_SIDEBAR_SORT_OPTIONS: ReadonlyArray<{
  value: ChatSidebarSortOption;
  label: string;
  short: string;
}> = [
  { value: "newest", label: "Newest first", short: "Newest" },
  { value: "oldest", label: "Oldest first", short: "Oldest" },
  { value: "name-asc", label: "Name (A–Z)", short: "A–Z" },
  { value: "name-desc", label: "Name (Z–A)", short: "Z–A" },
];

export const TAB_CREATE_LABELS: Record<ChatSidebarTab, string> = {
  conversation: "New chat",
  roleplay: "New RP",
  fanfic: "New fic",
  trance: "New session",
};

export const TAB_SEARCH_PLACEHOLDERS: Record<ChatSidebarTab, string> = {
  conversation: "Search conversations...",
  roleplay: "Search roleplays...",
  fanfic: "Search fics...",
  trance: "Search trance sessions...",
};

export const TAB_ACCENT_BAR_CLASS: Record<ChatSidebarTab, string> = {
  conversation: "bg-[var(--primary)]",
  roleplay: "bg-emerald-400",
  fanfic: "bg-amber-400",
  trance: "bg-violet-400",
};

export function runChatSidebarNewChatAction({
  mode,
  isMobile,
  closeSidebar,
  startNewChat,
}: {
  mode: ChatMode;
  isMobile: boolean;
  closeSidebar: () => void;
  startNewChat: (mode: ChatMode) => void;
}): void {
  if (isMobile) closeSidebar();
  startNewChat(mode);
}

export function runChatSidebarRevealSetupAction({
  isMobile,
  closeSidebar,
  revealSetup,
}: {
  isMobile: boolean;
  closeSidebar: () => void;
  revealSetup: () => boolean;
}): void {
  if (isMobile) closeSidebar();
  revealSetup();
}

export interface ChatSidebarRecoveryActionHandlers {
  retry: () => void;
  create: () => void;
  clearFilters: () => void;
  connectServer: () => void;
  openConnections: () => void;
  viewHealth: () => void;
  copySupportDetails: () => void;
}

export function runChatSidebarRecoveryAction(
  actionId: ChatSidebarRecoveryActionId,
  actions: ChatSidebarRecoveryActionHandlers,
): void {
  switch (actionId) {
    case "retry":
      actions.retry();
      return;
    case "create":
      actions.create();
      return;
    case "clear-filters":
      actions.clearFilters();
      return;
    case "connect-server":
      actions.connectServer();
      return;
    case "open-connections":
      actions.openConnections();
      return;
    case "view-health":
      actions.viewHealth();
      return;
    case "copy-support-details":
      actions.copySupportDetails();
      return;
  }
}

export function extractChatTags(metadata: Record<string, unknown>): string[] {
  const raw = metadata.tags;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(trimmed);
  }
  return tags;
}

export function nextUntitledFolderName(existingFolders: readonly ChatFolder[]): string {
  const used = new Set(existingFolders.map((folder) => folder.name.trim().toLowerCase()));
  if (!used.has("new folder")) return "New Folder";
  let suffix = 2;
  while (used.has(`new folder ${suffix}`)) {
    suffix += 1;
  }
  return `New Folder ${suffix}`;
}

export function reorderFolderIds(orderedIds: readonly string[], sourceId: string, targetId: string): string[] | null {
  if (sourceId === targetId) return null;
  const fromIndex = orderedIds.indexOf(sourceId);
  const toIndex = orderedIds.indexOf(targetId);
  if (fromIndex < 0 || toIndex < 0) return null;
  const next = [...orderedIds];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return null;
  next.splice(toIndex, 0, moved);
  return next;
}

export function collectChatCharacterIds(chats: readonly ChatListItem[]): string[] {
  const ids = new Set<string>();
  for (const chat of chats) {
    for (const id of normalizeChatCharacterIds(chat.characterIds)) {
      ids.add(id);
    }
    const meta = parseChatMetadata(chat.metadata);
    if (Array.isArray(meta.autonomousUnreadCharacterIds)) {
      for (const rawId of meta.autonomousUnreadCharacterIds) {
        if (typeof rawId === "string" && rawId.trim()) {
          ids.add(rawId.trim());
        }
      }
    }
  }
  return Array.from(ids);
}
