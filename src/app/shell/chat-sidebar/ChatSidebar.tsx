import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { FolderPlus, ListChecks, Plus, Star, Tag, X } from "lucide-react";
import { toast } from "sonner";

import type { ChatFolder, ChatMode } from "../../../engine/contracts/types/chat";
import { useChatSurfaceCharacterSummariesByIds } from "../../../features/catalog/characters/index";
import {
  confirmChatDeletion,
  MESSAGE_SEARCH_MIN_CHARS,
  useBulkExportChats,
  useChatFolders,
  useChatSummaries,
  useCreateFolder,
  useDeleteChat,
  useDeleteChatGroup,
  useDeleteChats,
  useDeleteFolder,
  useMoveChat,
  useReorderFolders,
  useUpdateChatMetadata,
  useUpdateFolder,
  type BulkChatExportFormat,
  type ChatListItem,
} from "../../../features/catalog/chats/sidebar";
import {
  CatalogActionBar,
  CatalogFilterPill,
  CatalogFilterRow,
  CatalogSearchStrip,
  TagFilterChip,
  TagFilterClear,
  tagFilterSummary,
} from "../../../features/catalog/components/CatalogPanelControls";
import {
  cycleTagFilter,
  hasTagFilters,
  keepExistingTagFilters,
  matchesTagFilters,
  NO_TAG_FILTERS,
  type TagFilters,
} from "../../../features/catalog/lib/tag-filters";
import type { MessageSearchResult } from "../../../shared/api/message-search-api";
import { ModeIcon } from "../../../shared/components/ModeIcon";
import { confirmDiscardPendingAppWork } from "../../../shared/lib/app-close-guard";
import { showConfirmDialog } from "../../../shared/lib/app-dialogs";
import { normalizeChatCharacterIds, parseChatMetadata } from "../../../shared/lib/chat-display";
import { revealSetupJourney } from "../../../shared/lib/setup-journey-reveal";
import { buildSupportReportText } from "../../../shared/lib/support-report";
import { cn, copyToClipboard } from "../../../shared/lib/utils";
import { useChatStore } from "../../../shared/stores/chat.store";
import { useMessageJumpStore } from "../../../shared/stores/message-jump.store";
import { useSetupJourneyStore } from "../../../shared/stores/setup-journey.store";
import { useUIStore } from "../../../shared/stores/ui.store";
import { useDelayedLoading } from "../../../shared/hooks/use-delayed-loading";
import {
  deleteSelectedChatsSequentially,
  deleteSingleChatWithConfirmation,
  formatDeleteSelectedChatsError,
} from "../chat-sidebar-batch-actions";
import { buildChatSidebarCharacterLookup, type ChatSidebarCharacterAvatar } from "../chat-sidebar-character-avatars";
import {
  chatSidebarRetryNote,
  getChatSidebarRecovery,
  type ChatSidebarRecoveryActionId,
} from "../chat-sidebar-recovery";
import { deriveChatSidebarRows, type ChatSidebarRow, type ChatSidebarSortOption } from "../chat-sidebar-rows";
import {
  buildChatSidebarListRows,
  ChatSidebarVirtualList,
  type ChatSidebarRowMeasure,
  type ChatSidebarVirtualRow,
} from "../chat-sidebar-virtual-list";
import { CHAT_MODE_LUCIDE_ICONS, ChatModeSwitch, type ChatSidebarTab } from "../ChatModeSwitch";
import { ChatSidebarMessageResults } from "../ChatSidebarMessageResults";
import { ColumnCollapseButton } from "../ColumnCollapseButton";
import { usePredictiveChatPreload } from "../use-predictive-chat-preload";
import { UserStatusBar } from "../UserStatusBar";
import { isNewChatJourneyPending, useStartNewChat } from "../useStartNewChat";
import {
  CHAT_DRAG_MIME,
  CHAT_SIDEBAR_SORT_OPTIONS,
  collectChatCharacterIds,
  extractChatTags,
  FOLDER_DRAG_MIME,
  nextUntitledFolderName,
  reorderFolderIds,
  runChatSidebarNewChatAction,
  runChatSidebarRecoveryAction,
  runChatSidebarRevealSetupAction,
  TAB_CREATE_LABELS,
  TAB_SEARCH_PLACEHOLDERS,
} from "./chat-sidebar-helpers";
import { ChatSidebarBatchBar, type BatchDeleteProgress } from "./ChatSidebarBatchBar";
import { ChatSidebarModals, type DeleteBranchTarget } from "./ChatSidebarModals";
import { ChatSidebarRecoveryView } from "./ChatSidebarRecoveryView";
import { ChatSidebarRowItem } from "./ChatSidebarRowItem";
import { FolderHeaderRow } from "./FolderHeaderRow";

const EMPTY_CHATS: ChatListItem[] = [];
const EMPTY_FOLDERS: ChatFolder[] = [];

export interface ChatSidebarProps {
  activeTab: ChatSidebarTab;
  onActiveTabChange: (tab: ChatSidebarTab) => void;
  onRequestClose: () => void;
  onCollapse?: () => void;
  statusInStrip?: boolean;
}

type SearchScope = "chats" | "messages";

interface ActiveChatSyncState {
  chatId: string | null;
  targetTab: ChatSidebarTab | null;
  targetFolderId: string | null;
  folderExpandRequested: boolean;
  folderSynced: boolean;
  scrolled: boolean;
}

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 768;
}

export function ChatSidebar({
  activeTab,
  onActiveTabChange,
  onRequestClose,
  onCollapse,
  statusInStrip = false,
}: ChatSidebarProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const unreadCounts = useChatStore((s) => s.unreadCounts);
  const hydrateUnread = useChatStore((s) => s.hydrateUnread);
  const setupJourneyIntent = useSetupJourneyStore((s) => s.intent);
  const newChatJourneyPending = isNewChatJourneyPending(setupJourneyIntent);
  const startNewChat = useStartNewChat();

  const {
    data: rawChats,
    isLoading: isChatsLoading,
    isError: isChatsError,
    error: chatsError,
    isFetching: isChatsFetching,
    failureCount: chatsFailureCount,
    failureReason: chatsFailureReason,
    refetch: refetchChats,
  } = useChatSummaries();
  const chats = rawChats ?? EMPTY_CHATS;
  const showSidebarSkeleton = useDelayedLoading(isChatsLoading);
  const { data: rawFolders } = useChatFolders();
  const folders = rawFolders ?? EMPTY_FOLDERS;

  const createFolderMut = useCreateFolder();
  const updateFolderMut = useUpdateFolder();
  const deleteFolderMut = useDeleteFolder();
  const reorderFoldersMut = useReorderFolders();
  const moveChatMut = useMoveChat();
  const updateChatMetadataMut = useUpdateChatMetadata();
  const deleteChatMut = useDeleteChat();
  const deleteChatsMut = useDeleteChats();
  const deleteChatGroupMut = useDeleteChatGroup();
  const bulkExportChatsMut = useBulkExportChats();

  const allCharacterIds = useMemo(() => collectChatCharacterIds(chats), [chats]);
  const { data: characterSummaries } = useChatSurfaceCharacterSummariesByIds(
    allCharacterIds,
    allCharacterIds.length > 0,
  );
  const characterLookup = useMemo(() => buildChatSidebarCharacterLookup(characterSummaries), [characterSummaries]);

  // Relative timestamp clock refreshed every 60 seconds
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  // Search, sort, and filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("chats");
  const [sort, setSort] = useState<ChatSidebarSortOption>("newest");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [tagFilters, setTagFilters] = useState<TagFilters>(NO_TAG_FILTERS);
  const [tagsExpanded, setTagsExpanded] = useState(false);

  // Multi-select state
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(() => new Set());
  const [batchDeleteProgress, setBatchDeleteProgress] = useState<BatchDeleteProgress | null>(null);
  const batchDeleteRunningRef = useRef(false);

  // Modal state
  const [tagEditChat, setTagEditChat] = useState<ChatListItem | null>(null);
  const [deleteBranchTarget, setDeleteBranchTarget] = useState<DeleteBranchTarget | null>(null);
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);

  // Drag-and-drop state
  const [draggedChatId, setDraggedChatId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | "unfiled" | null>(null);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [folderDropTargetId, setFolderDropTargetId] = useState<string | null>(null);

  // Branch group memory: remember the last viewed chat in each branch group
  const [lastActiveChatIdsByGroup, setLastActiveChatIdsByGroup] = useState<Map<string, string>>(() => new Map());

  // Active-chat sync refs
  const navRef = useRef<HTMLElement | null>(null);
  const internalNavRef = useRef(false);
  const syncRef = useRef<ActiveChatSyncState>({
    chatId: null,
    targetTab: null,
    targetFolderId: null,
    folderExpandRequested: false,
    folderSynced: false,
    scrolled: false,
  });

  // Predictive preloading for visible chats
  const preloadChat = usePredictiveChatPreload({ chats, activeChatId });

  // Reset tab-scoped filters & multi-select when switching activeTab
  const prevTabRef = useRef(activeTab);
  useEffect(() => {
    if (prevTabRef.current === activeTab) return;
    prevTabRef.current = activeTab;
    setMultiSelectMode(false);
    setSelectedChatIds(new Set());
    setTagFilters(NO_TAG_FILTERS);
    setTagsExpanded(false);
    setPinnedOnly(false);
    if (activeTab === "fanfic" || activeTab === "trance") {
      setSearchScope("chats");
    }
  }, [activeTab]);

  // Track last active chat per branch group
  useEffect(() => {
    if (!activeChatId) return;
    const active = chats.find((chat) => chat.id === activeChatId);
    if (!active?.groupId) return;
    const groupId = active.groupId;
    setLastActiveChatIdsByGroup((prev) => {
      if (prev.get(groupId) === active.id) return prev;
      const next = new Map(prev);
      next.set(groupId, active.id);
      return next;
    });
  }, [activeChatId, chats]);

  // Hydrate unread counts from chat metadata
  useEffect(() => {
    if (chats.length === 0) return;
    const unreadItems: Array<{
      chatId: string;
      count: number;
      characterName: string;
      avatarUrl: string | null;
      avatarCrop?: ChatSidebarCharacterAvatar["avatarCrop"];
    }> = [];

    for (const chat of chats) {
      const meta = parseChatMetadata(chat.metadata);
      const count = typeof meta.autonomousUnreadCount === "number" ? meta.autonomousUnreadCount : 0;
      if (count <= 0) continue;

      const unreadCharIds = Array.isArray(meta.autonomousUnreadCharacterIds)
        ? meta.autonomousUnreadCharacterIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : [];
      const fallbackCharIds = normalizeChatCharacterIds(chat.characterIds);
      const primaryCharId = unreadCharIds[0] ?? fallbackCharIds[0];
      const avatar = primaryCharId ? characterLookup.get(primaryCharId) : undefined;

      unreadItems.push({
        chatId: chat.id,
        count,
        characterName: avatar?.name ?? chat.name ?? "Character",
        avatarUrl: avatar?.avatarUrl ?? null,
        avatarCrop: avatar?.avatarCrop ?? null,
      });
    }

    hydrateUnread(
      unreadItems,
      chats.map((chat) => chat.id),
    );
  }, [chats, characterLookup, hydrateUnread]);

  // Compute unread counts per mode tab
  const unreadByTab = useMemo(() => {
    const totals: Record<ChatSidebarTab, number> = {
      conversation: 0,
      roleplay: 0,
      fanfic: 0,
      trance: 0,
    };
    for (const chat of chats) {
      const count = unreadCounts.get(chat.id) ?? 0;
      if (count > 0 && chat.mode in totals) {
        totals[chat.mode] += count;
      }
    }
    return totals;
  }, [chats, unreadCounts]);

  // Filter chats for current mode tab
  const modeChats = useMemo(() => chats.filter((chat) => chat.mode === activeTab), [activeTab, chats]);

  // All tags present in current mode tab
  const allTags = useMemo(() => {
    const tagMap = new Map<string, string>();
    for (const chat of modeChats) {
      const meta = parseChatMetadata(chat.metadata);
      for (const tag of extractChatTags(meta)) {
        const key = tag.toLowerCase();
        if (!tagMap.has(key)) tagMap.set(key, tag);
      }
    }
    return Array.from(tagMap.values()).sort((a, b) => a.localeCompare(b));
  }, [modeChats]);

  // Prune stale tag filters when tags disappear
  useEffect(() => {
    setTagFilters((current) => keepExistingTagFilters(current, allTags));
  }, [allTags]);

  // Mode folders + optimistic local order
  const modeFolders = useMemo(
    () =>
      folders
        .filter((folder) => folder.mode === activeTab)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activeTab, folders],
  );
  const [localFolderOrder, setLocalFolderOrder] = useState<string[]>([]);
  useEffect(() => {
    const nextOrder = modeFolders.map((folder) => folder.id);
    setLocalFolderOrder((current) =>
      current.length === nextOrder.length && current.every((id, index) => id === nextOrder[index])
        ? current
        : nextOrder,
    );
  }, [modeFolders]);

  const updateFolder = updateFolderMut.mutate;

  // Active-chat sync effect: align tab, clear filters (if external nav), expand folder once, scroll into view once
  useEffect(() => {
    if (!activeChatId) {
      syncRef.current = {
        chatId: null,
        targetTab: null,
        targetFolderId: null,
        folderExpandRequested: false,
        folderSynced: false,
        scrolled: false,
      };
      return;
    }

    const activeChat = chats.find((chat) => chat.id === activeChatId);
    if (!activeChat) return;

    if (syncRef.current.chatId !== activeChatId) {
      const wasInternal = internalNavRef.current;
      internalNavRef.current = false;
      syncRef.current = {
        chatId: activeChatId,
        targetTab: activeChat.mode,
        targetFolderId: activeChat.folderId ?? null,
        folderExpandRequested: false,
        folderSynced: !activeChat.folderId,
        scrolled: false,
      };

      if (activeChat.mode !== activeTab) {
        onActiveTabChange(activeChat.mode);
      }
      if (!wasInternal) {
        setSearchQuery("");
        setSearchScope("chats");
        setTagFilters(NO_TAG_FILTERS);
        setPinnedOnly(false);
      }
    }

    const sync = syncRef.current;
    if (sync.targetTab && activeTab !== sync.targetTab) {
      return;
    }

    if (sync.targetFolderId && !sync.folderSynced) {
      const folder = folders.find((item) => item.id === sync.targetFolderId);
      if (folder?.collapsed) {
        if (!sync.folderExpandRequested) {
          sync.folderExpandRequested = true;
          updateFolder({ id: folder.id, collapsed: false });
        }
        return;
      }
      if (folder) {
        sync.folderSynced = true;
      }
    }

    if (sync.scrolled) return;

    const timer = window.setTimeout(() => {
      sync.scrolled = true;
      const row = navRef.current?.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(activeChatId)}"]`);
      row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeChatId, activeTab, chats, folders, onActiveTabChange, updateFolder]);

  // Message search availability
  const trimmedSearch = searchQuery.trim();
  const messageSearchAvailable =
    activeTab !== "fanfic" && activeTab !== "trance" && trimmedSearch.length >= MESSAGE_SEARCH_MIN_CHARS;
  const showMessageResults = messageSearchAvailable && searchScope === "messages";

  // Filtered + sorted chat rows
  const filteredModeChats = useMemo(() => {
    const queryLower = trimmedSearch.toLowerCase();
    return modeChats.filter((chat) => {
      const meta = parseChatMetadata(chat.metadata);
      if (pinnedOnly && meta.pinned !== true) return false;
      const tags = extractChatTags(meta);
      if (hasTagFilters(tagFilters) && !matchesTagFilters(tags, tagFilters)) return false;
      if (queryLower) {
        const nameMatches = (chat.name ?? "").toLowerCase().includes(queryLower);
        const tagMatches = tags.some((tag) => tag.toLowerCase().includes(queryLower));
        const charMatches = normalizeChatCharacterIds(chat.characterIds).some((id) =>
          (characterLookup.get(id)?.name ?? "").toLowerCase().includes(queryLower),
        );
        if (!nameMatches && !tagMatches && !charMatches) return false;
      }
      return true;
    });
  }, [characterLookup, modeChats, pinnedOnly, tagFilters, trimmedSearch]);

  const displayChats = useMemo(
    () =>
      deriveChatSidebarRows({
        allChats: modeChats,
        filteredChats: filteredModeChats,
        activeChatId,
        lastActiveChatIdsByGroup,
        sort,
      }),
    [activeChatId, filteredModeChats, lastActiveChatIdsByGroup, modeChats, sort],
  );

  // Partition into pinned, folders, and unfiled
  const { pinnedChats, folderChatsMap, unfiledChats } = useMemo(() => {
    const pinned: ChatSidebarRow<ChatListItem>[] = [];
    const byFolder = new Map<string, ChatSidebarRow<ChatListItem>[]>();
    const unfiled: ChatSidebarRow<ChatListItem>[] = [];
    const validFolderIds = new Set(modeFolders.map((folder) => folder.id));

    for (const row of displayChats) {
      const meta = parseChatMetadata(row.chat.metadata);
      if (meta.pinned === true) {
        pinned.push(row);
        continue;
      }
      const folderId = row.chat.folderId;
      if (folderId && validFolderIds.has(folderId)) {
        const list = byFolder.get(folderId);
        if (list) list.push(row);
        else byFolder.set(folderId, [row]);
      } else {
        unfiled.push(row);
      }
    }

    return { pinnedChats: pinned, folderChatsMap: byFolder, unfiledChats: unfiled };
  }, [displayChats, modeFolders]);

  const virtualRows = useMemo(
    () =>
      buildChatSidebarListRows({
        pinnedChats,
        localFolderOrder,
        modeFolders,
        folderChatsMap,
        unfiledChats,
        includeUnfiledDropZone: unfiledChats.length > 0 || draggedChatId !== null,
        pinnedOnly,
      }),
    [draggedChatId, folderChatsMap, localFolderOrder, modeFolders, pinnedChats, pinnedOnly, unfiledChats],
  );

  const activeGroupId = useMemo(() => {
    if (!activeChatId) return null;
    return chats.find((chat) => chat.id === activeChatId)?.groupId ?? null;
  }, [activeChatId, chats]);

  // Keep selectedChatIds pruned to currently displayed chats
  useEffect(() => {
    if (!multiSelectMode) return;
    const visibleIds = new Set(displayChats.map((row) => row.chat.id));
    setSelectedChatIds((current) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [displayChats, multiSelectMode]);

  // Tab switch with pending work guard
  const selectTab = useCallback(
    async (tab: ChatSidebarTab): Promise<boolean> => {
      if (tab === activeTab) return false;
      const confirmed = await confirmDiscardPendingAppWork({
        purpose: "navigation",
        title: "Switch chat modes?",
        confirmLabel: "Switch anyway",
      });
      if (!confirmed) return false;
      onActiveTabChange(tab);
      return true;
    },
    [activeTab, onActiveTabChange],
  );

  const handleNewChatFromTab = useCallback(() => {
    runChatSidebarNewChatAction({
      mode: activeTab as ChatMode,
      isMobile: isNarrowViewport(),
      closeSidebar: onRequestClose,
      startNewChat,
    });
  }, [activeTab, onRequestClose, startNewChat]);

  const handleRevealSetup = useCallback(() => {
    runChatSidebarRevealSetupAction({
      isMobile: isNarrowViewport(),
      closeSidebar: onRequestClose,
      revealSetup: revealSetupJourney,
    });
  }, [onRequestClose]);

  const handleCreateFolder = useCallback(() => {
    const name = nextUntitledFolderName(modeFolders);
    createFolderMut.mutate({ name, mode: activeTab });
  }, [activeTab, createFolderMut, modeFolders]);

  const handleSelectChat = useCallback(
    async (chat: ChatListItem) => {
      if (chat.id !== activeChatId) {
        const confirmed = await confirmDiscardPendingAppWork({
          purpose: "navigation",
          title: "Switch chats?",
          confirmLabel: "Switch anyway",
        });
        if (!confirmed) return;
      }
      const ui = useUIStore.getState();
      if (ui.hasAnyDetailOpen()) ui.closeAllDetails();
      internalNavRef.current = true;
      setActiveChatId(chat.id);
      ui.setMobileChatToolsOpen(false);
      if (isNarrowViewport()) onRequestClose();
    },
    [activeChatId, onRequestClose, setActiveChatId],
  );

  const handleOpenMessageResult = useCallback(
    async (result: MessageSearchResult) => {
      if (result.chatId !== activeChatId) {
        const confirmed = await confirmDiscardPendingAppWork({
          purpose: "navigation",
          title: "Switch chats?",
          confirmLabel: "Switch anyway",
        });
        if (!confirmed) return;
      }
      const ui = useUIStore.getState();
      if (ui.hasAnyDetailOpen()) ui.closeAllDetails();
      internalNavRef.current = true;
      setActiveChatId(result.chatId);
      useMessageJumpStore.getState().requestJump(result.chatId, result.messageId);
      ui.setMobileChatToolsOpen(false);
      if (isNarrowViewport()) onRequestClose();
    },
    [activeChatId, onRequestClose, setActiveChatId],
  );

  const clearAllFilters = useCallback(() => {
    setSearchQuery("");
    setSearchScope("chats");
    setTagFilters(NO_TAG_FILTERS);
    setPinnedOnly(false);
    setTagsExpanded(false);
  }, []);

  // Recovery action dispatcher
  const runRecoveryAction = useCallback(
    (actionId: ChatSidebarRecoveryActionId) => {
      runChatSidebarRecoveryAction(actionId, {
        retry: () => {
          void refetchChats();
        },
        create: () => {
          if (newChatJourneyPending) handleRevealSetup();
          else handleNewChatFromTab();
        },
        clearFilters: clearAllFilters,
        connectServer: () => {
          const ui = useUIStore.getState();
          ui.setSettingsTab("advanced");
          ui.openRightPanel("settings");
        },
        openConnections: () => {
          useUIStore.getState().openRightPanel("connections");
        },
        viewHealth: () => {
          const ui = useUIStore.getState();
          ui.setSettingsTab("health");
          ui.openRightPanel("settings");
        },
        copySupportDetails: () => {
          const detailText = chatsError instanceof Error ? chatsError.message : String(chatsError ?? "Unknown error");
          const report = buildSupportReportText({
            source: "query-error",
            reportText: `Chat sidebar load error:\n${detailText}`,
          });
          void copyToClipboard(report).then((ok) => {
            if (ok) toast.success("Support details copied to clipboard.");
            else toast.error("Could not copy support details.");
          });
        },
      });
    },
    [chatsError, clearAllFilters, handleNewChatFromTab, handleRevealSetup, newChatJourneyPending, refetchChats],
  );

  // Chat row actions
  const handleTogglePin = useCallback(
    (chat: ChatListItem, pinned: boolean) => {
      updateChatMetadataMut.mutate({ id: chat.id, pinned });
    },
    [updateChatMetadataMut],
  );

  const handleSaveTags = useCallback(
    (chatId: string, tags: string[]) => {
      updateChatMetadataMut.mutate({ id: chatId, tags });
    },
    [updateChatMetadataMut],
  );

  const handleDeleteSingleChat = useCallback(
    async (chat: ChatListItem) => {
      await deleteSingleChatWithConfirmation({
        chatId: chat.id,
        activeChatId,
        confirmDeletion: () => confirmChatDeletion(1),
        deleteChat: (input) => deleteChatMut.mutateAsync({ ...input, groupId: chat.groupId }),
        setActiveChatId,
      });
    },
    [activeChatId, deleteChatMut, setActiveChatId],
  );

  const handleDeleteEntireGroup = useCallback(
    async (chat: ChatListItem) => {
      if (!chat.groupId) return;
      const groupMembers = chats.filter((item) => item.groupId === chat.groupId);
      const confirmation = await confirmChatDeletion(groupMembers.length || 1);
      if (!confirmation.confirmed) return;
      await deleteChatGroupMut.mutateAsync({
        groupId: chat.groupId,
        deleteMemories: confirmation.deleteMemories,
      });
      if (activeChatId && groupMembers.some((item) => item.id === activeChatId)) {
        setActiveChatId(null);
      }
    },
    [activeChatId, chats, deleteChatGroupMut, setActiveChatId],
  );

  const handleRequestDeleteChat = useCallback(
    (chat: ChatListItem, branchCount: number) => {
      if (branchCount > 1 && chat.groupId) {
        setDeleteBranchTarget({ chat, branchCount });
        return;
      }
      void handleDeleteSingleChat(chat);
    },
    [handleDeleteSingleChat],
  );

  // Folder actions
  const handleToggleFolderCollapse = useCallback(
    (folder: ChatFolder) => {
      updateFolderMut.mutate({ id: folder.id, collapsed: !folder.collapsed });
    },
    [updateFolderMut],
  );

  const handleRenameFolder = useCallback(
    (folderId: string, name: string) => {
      updateFolderMut.mutate({ id: folderId, name });
    },
    [updateFolderMut],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      const folder = modeFolders.find((item) => item.id === folderId);
      const confirmed = await showConfirmDialog({
        title: "Delete Folder",
        message: `Delete folder "${folder?.name ?? "this folder"}"? Chats inside will be moved to Unfiled.`,
        confirmLabel: "Delete Folder",
        tone: "destructive",
      });
      if (!confirmed) return;
      deleteFolderMut.mutate(folderId);
    },
    [deleteFolderMut, modeFolders],
  );

  // Drag-and-drop handlers: chats
  const handleChatDragStart = useCallback((event: DragEvent<HTMLDivElement>, chatId: string) => {
    setDraggedChatId(chatId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(CHAT_DRAG_MIME, chatId);
  }, []);

  const handleChatDragEnd = useCallback(() => {
    setDraggedChatId(null);
    setDropTargetFolderId(null);
  }, []);

  const handleChatDragOverFolder = useCallback((event: DragEvent<HTMLDivElement>, folderId: string | "unfiled") => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetFolderId(folderId);
  }, []);

  const handleChatDragLeaveFolder = useCallback((folderId: string | "unfiled") => {
    setDropTargetFolderId((current) => (current === folderId ? null : current));
  }, []);

  const handleChatDropOnFolder = useCallback(
    (event: DragEvent<HTMLDivElement>, targetFolderId: string | null) => {
      event.preventDefault();
      const chatId = event.dataTransfer.getData(CHAT_DRAG_MIME) || draggedChatId;
      setDraggedChatId(null);
      setDropTargetFolderId(null);
      if (!chatId) return;
      const chat = chats.find((item) => item.id === chatId);
      if (!chat) return;
      const currentFolderId = chat.folderId ?? null;
      if (currentFolderId === targetFolderId) return;
      moveChatMut.mutate({ chatId, folderId: targetFolderId });
    },
    [chats, draggedChatId, moveChatMut],
  );

  // Drag-and-drop handlers: folders
  const handleFolderDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, folderId: string) => {
      if (modeFolders.length < 2) return;
      setDraggedFolderId(folderId);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(FOLDER_DRAG_MIME, folderId);
    },
    [modeFolders.length],
  );

  const handleFolderDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>, targetFolderId: string) => {
      if (modeFolders.length < 2) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (draggedFolderId !== targetFolderId) {
        setFolderDropTargetId(targetFolderId);
      }
    },
    [draggedFolderId, modeFolders.length],
  );

  const handleFolderDrop = useCallback(
    (event: DragEvent<HTMLDivElement>, targetFolderId: string) => {
      event.preventDefault();
      const sourceId = event.dataTransfer.getData(FOLDER_DRAG_MIME) || draggedFolderId;
      setDraggedFolderId(null);
      setFolderDropTargetId(null);
      if (!sourceId || modeFolders.length < 2) return;
      const nextOrder = reorderFolderIds(localFolderOrder, sourceId, targetFolderId);
      if (!nextOrder) return;
      setLocalFolderOrder(nextOrder);
      reorderFoldersMut.mutate({ mode: activeTab, orderedIds: nextOrder });
    },
    [activeTab, draggedFolderId, localFolderOrder, modeFolders.length, reorderFoldersMut],
  );

  const handleFolderDragEnd = useCallback(() => {
    setDraggedFolderId(null);
    setFolderDropTargetId(null);
  }, []);

  // Multi-select batch actions
  const exitMultiSelect = useCallback(() => {
    setMultiSelectMode(false);
    setSelectedChatIds(new Set());
  }, []);

  const toggleSelectChat = useCallback((chatId: string) => {
    setSelectedChatIds((current) => {
      const next = new Set(current);
      if (next.has(chatId)) next.delete(chatId);
      else next.add(chatId);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedChatIds(new Set(displayChats.map((row) => row.chat.id)));
  }, [displayChats]);

  const handleBatchMove = useCallback(
    (folderId: string | null) => {
      const ids = Array.from(selectedChatIds);
      for (const chatId of ids) {
        const chat = chats.find((item) => item.id === chatId);
        if (!chat || (chat.folderId ?? null) === folderId) continue;
        moveChatMut.mutate({ chatId, folderId });
      }
      exitMultiSelect();
    },
    [chats, exitMultiSelect, moveChatMut, selectedChatIds],
  );

  const handleBatchExport = useCallback(
    async (format: BulkChatExportFormat) => {
      const ids = Array.from(selectedChatIds);
      if (ids.length === 0) return;
      await bulkExportChatsMut.mutateAsync({ chatIds: ids, format, scope: "selected" });
    },
    [bulkExportChatsMut, selectedChatIds],
  );

  const handleBatchDelete = useCallback(async () => {
    if (batchDeleteRunningRef.current) return;
    const ids = Array.from(selectedChatIds);
    if (ids.length === 0) return;
    const confirmation = await confirmChatDeletion(ids.length);
    if (!confirmation.confirmed) return;

    batchDeleteRunningRef.current = true;
    setBatchDeleteProgress({ done: 0, total: ids.length });
    try {
      const deletedCount = await deleteSelectedChatsSequentially({
        chatIds: ids,
        activeChatId,
        deleteMemories: confirmation.deleteMemories,
        deleteChats: (input) => deleteChatsMut.mutateAsync(input),
        setActiveChatId,
        exitMultiSelect,
        onProgress: (done, total) => setBatchDeleteProgress({ done, total }),
      });
      toast.success(`Deleted ${deletedCount} chat${deletedCount === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.error(formatDeleteSelectedChatsError(error));
    } finally {
      batchDeleteRunningRef.current = false;
      setBatchDeleteProgress(null);
    }
  }, [activeChatId, deleteChatsMut, exitMultiSelect, selectedChatIds, setActiveChatId]);

  // Derived UI flags
  const hasFilters = trimmedSearch.length > 0 || pinnedOnly || hasTagFilters(tagFilters);
  const tagSummary = tagFilterSummary(tagFilters);
  const errorRecovery = useMemo(
    () => getChatSidebarRecovery(chatsError, { mode: activeTab, state: "error" }),
    [activeTab, chatsError],
  );
  const emptyRecovery = useMemo(
    () => getChatSidebarRecovery(null, { mode: activeTab, state: "empty", hasFilters }),
    [activeTab, hasFilters],
  );

  const renderSectionHeader = (
    row: Extract<ChatSidebarVirtualRow<ChatFolder, ChatSidebarRow<ChatListItem>>, { type: "section" }>,
    style: CSSProperties,
    measure: ChatSidebarRowMeasure,
  ) => {
    if (row.section === "unfiled") {
      const isDropTarget = dropTargetFolderId === "unfiled";
      return (
        <div
          key={row.key}
          {...measure}
          style={style}
          data-chat-folder-root=""
          onDragOver={(event) => handleChatDragOverFolder(event, "unfiled")}
          onDragLeave={() => handleChatDragLeaveFolder("unfiled")}
          onDrop={(event) => handleChatDropOnFolder(event, null)}
          className={cn(
            "flex items-center px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] transition-colors",
            isDropTarget && "rounded-lg bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/40",
          )}
        >
          {draggedChatId ? "Drop here to unfile" : modeFolders.length > 0 ? "Unfiled" : ""}
        </div>
      );
    }

    if (row.section === "folders") {
      return (
        <div
          key={row.key}
          {...measure}
          style={style}
          className="flex items-center justify-between px-2 pb-1 pt-2 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]"
        >
          <span>
            {row.label} ({row.folderCount})
          </span>
          <button
            type="button"
            onClick={handleCreateFolder}
            aria-label="New folder"
            title="New folder"
            className="rounded p-0.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <Plus size="0.75rem" aria-hidden="true" />
          </button>
        </div>
      );
    }

    return (
      <div
        key={row.key}
        {...measure}
        style={style}
        className="flex items-center gap-1 px-2 pb-1 pt-1.5 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]"
      >
        <Star size="0.625rem" className="fill-amber-400 text-amber-400" aria-hidden="true" />
        <span>{row.label}</span>
      </div>
    );
  };

  return (
    <nav
      ref={navRef}
      data-component="ChatSidebar"
      aria-label="Chat navigation"
      className="mari-chat-sidebar flex h-full flex-col"
    >
      {/* Header */}
      <div
        className={cn(
          "mari-sidebar-header relative flex h-12 shrink-0 items-center gap-1.5 bg-[var(--card)]/80 px-2 backdrop-blur-sm",
          onCollapse && "pl-0",
        )}
      >
        {onCollapse && <ColumnCollapseButton onCollapse={onCollapse} />}
        <h2 className="sr-only">Chats</h2>
        <ChatModeSwitch activeTab={activeTab} unreadByTab={unreadByTab} onSelect={selectTab} />
        <button
          type="button"
          onClick={onRequestClose}
          aria-label="Back to chat"
          title="Back to chat"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] md:hidden"
        >
          <X size="1rem" aria-hidden="true" />
        </button>
      </div>

      {/* Action bar */}
      <CatalogActionBar
        tone="koi"
        selectionMode={multiSelectMode}
        onCreate={newChatJourneyPending ? handleRevealSetup : handleNewChatFromTab}
        createLabel={newChatJourneyPending ? "Finish setup" : TAB_CREATE_LABELS[activeTab]}
        createTitle={newChatJourneyPending ? "Finish setup" : TAB_CREATE_LABELS[activeTab]}
        createIcon={
          newChatJourneyPending ? <ListChecks size="0.8125rem" className="shrink-0" aria-hidden="true" /> : undefined
        }
        extraAction={{
          label: "Folder",
          title: "New folder",
          icon: <FolderPlus size="0.8125rem" className="shrink-0" aria-hidden="true" />,
          onClick: handleCreateFolder,
          disabled: createFolderMut.isPending,
        }}
        onToggleSelectionMode={() => {
          if (multiSelectMode) exitMultiSelect();
          else setMultiSelectMode(true);
        }}
        selectDisabled={batchDeleteProgress !== null || (!multiSelectMode && displayChats.length === 0)}
      />

      {/* Search & sort */}
      {showMessageResults ? (
        <CatalogSearchStrip
          search={searchQuery}
          onSearchChange={setSearchQuery}
          placeholder={TAB_SEARCH_PLACEHOLDERS[activeTab]}
        />
      ) : (
        <CatalogSearchStrip
          search={searchQuery}
          onSearchChange={setSearchQuery}
          placeholder={TAB_SEARCH_PLACEHOLDERS[activeTab]}
          sort={sort}
          sortOptions={CHAT_SIDEBAR_SORT_OPTIONS}
          onSortChange={setSort}
        />
      )}

      {/* Search scope tabs (Chats vs Messages) */}
      {messageSearchAvailable && (
        <div
          role="tablist"
          aria-label="Search in"
          className="flex items-center gap-1 border-b border-[var(--border)]/40 px-3 py-1.5"
        >
          {(
            [
              { id: "chats", label: "Chats" },
              { id: "messages", label: "Messages" },
            ] as const
          ).map((scope) => {
            const active = searchScope === scope.id;
            return (
              <button
                key={scope.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSearchScope(scope.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[0.6875rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                  active
                    ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                )}
              >
                {scope.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Filter pills (hidden while viewing message search results) */}
      {!showMessageResults && (
        <>
          <CatalogFilterRow label="Filter chats">
            <CatalogFilterPill
              active={!pinnedOnly && !hasTagFilters(tagFilters)}
              pressed={!pinnedOnly && !hasTagFilters(tagFilters)}
              onClick={() => {
                setPinnedOnly(false);
                setTagFilters(NO_TAG_FILTERS);
              }}
            >
              All
            </CatalogFilterPill>
            <CatalogFilterPill
              active={pinnedOnly}
              pressed={pinnedOnly}
              onClick={() => setPinnedOnly((current) => !current)}
            >
              <Star size="0.625rem" className={pinnedOnly ? "fill-current" : undefined} aria-hidden="true" />
              Pinned
            </CatalogFilterPill>
            {allTags.length > 0 && (
              <CatalogFilterPill
                active={tagsExpanded || hasTagFilters(tagFilters)}
                expanded={tagsExpanded}
                onClick={() => setTagsExpanded((expanded) => !expanded)}
              >
                <Tag size="0.625rem" aria-hidden="true" />
                <span>
                  Tags ({allTags.length}){tagSummary ? ` · ${tagSummary}` : ""}
                </span>
              </CatalogFilterPill>
            )}
          </CatalogFilterRow>

          {tagsExpanded && allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)]/40 px-3 pb-2">
              {allTags.map((tag) => (
                <TagFilterChip
                  key={tag}
                  tag={tag}
                  mode={tagFilters[tag]}
                  onCycle={() => setTagFilters((current) => cycleTagFilter(current, tag))}
                />
              ))}
              {hasTagFilters(tagFilters) && <TagFilterClear onClear={() => setTagFilters(NO_TAG_FILTERS)} />}
            </div>
          )}
        </>
      )}

      {/* Main body: message search results, loading, error, empty, or virtual list */}
      {showMessageResults ? (
        <div className="flex min-h-0 flex-1 flex-col px-1 pt-2">
          <ChatSidebarMessageResults
            query={searchQuery}
            mode={activeTab as "conversation" | "roleplay"}
            characterName={(id) => characterLookup.get(id)?.name}
            activeMessageChatId={activeChatId}
            onOpen={(result) => void handleOpenMessageResult(result)}
          />
        </div>
      ) : isChatsLoading ? (
        <div className="flex flex-1 flex-col gap-2 px-3 py-3">
          {showSidebarSkeleton && (
            <>
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="h-14 animate-pulse rounded-xl bg-[var(--sidebar-accent)]/40"
                  aria-hidden="true"
                />
              ))}
              {chatsFailureCount > 0 && (
                <p role="status" className="mt-1 text-center text-[0.6875rem] text-[var(--muted-foreground)]">
                  {chatSidebarRetryNote(chatsFailureReason)}
                </p>
              )}
            </>
          )}
        </div>
      ) : isChatsError ? (
        <div className="flex flex-1 flex-col items-center justify-center px-4 py-6">
          <ChatSidebarRecoveryView recovery={errorRecovery} isFetching={isChatsFetching} onAction={runRecoveryAction} />
        </div>
      ) : displayChats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--secondary)] text-[var(--muted-foreground)]">
            <ModeIcon mode={activeTab} fallback={CHAT_MODE_LUCIDE_ICONS[activeTab]("1.25rem")} size="1.375rem" />
          </div>
          <ChatSidebarRecoveryView recovery={emptyRecovery} onAction={runRecoveryAction} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-1.5 pt-1">
          <ChatSidebarVirtualList
            rows={virtualRows}
            activeChatId={activeChatId}
            activeGroupId={activeGroupId}
            renderSectionHeader={renderSectionHeader}
            renderFolderHeader={(row, style, measure) => (
              <FolderHeaderRow
                key={row.key}
                folder={row.folder}
                entriesCount={row.entriesCount}
                style={style}
                measure={measure}
                isDropTarget={dropTargetFolderId === row.folder.id}
                isFolderDropTarget={folderDropTargetId === row.folder.id}
                draggedChatId={draggedChatId}
                draggedFolderId={draggedFolderId}
                onToggleCollapse={handleToggleFolderCollapse}
                onRename={handleRenameFolder}
                onDelete={(folderId) => void handleDeleteFolder(folderId)}
                onChatDragOver={(event, folderId) => handleChatDragOverFolder(event, folderId)}
                onChatDragLeave={(folderId) => handleChatDragLeaveFolder(folderId)}
                onChatDrop={(event, folderId) => handleChatDropOnFolder(event, folderId)}
                onFolderDragStart={handleFolderDragStart}
                onFolderDragOver={handleFolderDragOver}
                onFolderDrop={handleFolderDrop}
                onFolderDragEnd={handleFolderDragEnd}
              />
            )}
            renderChatRow={(entry, row) => {
              const isActive =
                entry.chat.id === activeChatId || (activeGroupId !== null && entry.chat.groupId === activeGroupId);
              return (
                <ChatSidebarRowItem
                  chat={entry.chat}
                  branchCount={entry.branchCount}
                  depth={row.depth}
                  isActive={isActive}
                  unreadCount={unreadCounts.get(entry.chat.id) ?? 0}
                  now={now}
                  multiSelectMode={multiSelectMode}
                  isSelected={selectedChatIds.has(entry.chat.id)}
                  canDragToFolder={modeFolders.length > 0}
                  isDragging={draggedChatId === entry.chat.id}
                  characterLookup={characterLookup}
                  onSelectChat={(chat) => void handleSelectChat(chat)}
                  onToggleSelect={toggleSelectChat}
                  onPreloadChat={preloadChat}
                  onEditTags={setTagEditChat}
                  onTogglePin={handleTogglePin}
                  onRequestDelete={handleRequestDeleteChat}
                  onDragStart={handleChatDragStart}
                  onDragEnd={handleChatDragEnd}
                />
              );
            }}
          />
        </div>
      )}

      {/* Multi-select batch footer */}
      {multiSelectMode && (
        <ChatSidebarBatchBar
          selectedCount={selectedChatIds.size}
          totalSelectableCount={displayChats.length}
          hasFolders={modeFolders.length > 0}
          isExporting={bulkExportChatsMut.isPending}
          deleteProgress={batchDeleteProgress}
          onSelectAll={handleSelectAll}
          onClearSelection={() => setSelectedChatIds(new Set())}
          onOpenMoveModal={() => setBatchMoveOpen(true)}
          onExport={(format) => void handleBatchExport(format)}
          onDeleteSelected={() => void handleBatchDelete()}
        />
      )}

      {/* Bottom user status bar when not in the Pond strip */}
      {!statusInStrip && <UserStatusBar variant="sidebar" />}

      {/* Modals */}
      <ChatSidebarModals
        tagEditChat={tagEditChat}
        allTags={allTags}
        onCloseTagEdit={() => setTagEditChat(null)}
        onSaveTags={handleSaveTags}
        deleteBranchTarget={deleteBranchTarget}
        onCloseDeleteBranch={() => setDeleteBranchTarget(null)}
        onDeleteSingleBranch={(chat) => void handleDeleteSingleChat(chat)}
        onDeleteEntireGroup={(chat) => void handleDeleteEntireGroup(chat)}
        batchMoveOpen={batchMoveOpen}
        selectedCount={selectedChatIds.size}
        modeFolders={modeFolders}
        onCloseBatchMove={() => setBatchMoveOpen(false)}
        onBatchMoveToFolder={handleBatchMove}
      />
    </nav>
  );
}
