# Chat Sidebar: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the left-hand chat navigation sidebar (`ChatSidebar`) and its folder header / recovery helpers previously implemented in `src/app/shell/ChatSidebar.tsx`. It is the only input the builder uses. It describes behavior, filtering/sorting/message-search, virtualized list integration, drag-and-drop (chats into folders and folder reordering), multi-select batch actions, tag editing, delete branch modal, active-chat tab/folder/scroll sync, unread hydration, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/app/shell/ChatSidebar.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/app/shell/chat-sidebar/` (for example: `index.ts`, `ChatSidebar.tsx`, `chat-sidebar-helpers.ts`, `ChatSidebarRowItem.tsx`, `FolderHeaderRow.tsx`, `ChatSidebarRecoveryView.tsx`, `ChatSidebarBatchBar.tsx`, `ChatSidebarModals.tsx`).

Export ONLY the symbols used by external callers and tests from `src/app/shell/chat-sidebar/index.ts` (avoid unused exports that trigger `knip`):

- `ChatSidebar`
- `type ChatSidebarTab`
- `FolderHeaderRow`
- `ChatSidebarRecoveryView`
- `runChatSidebarNewChatAction`
- `runChatSidebarRecoveryAction`
- `runChatSidebarRevealSetupAction`

Update:

- `src/app/shell/AppShell.tsx` to import `ChatSidebar` and `type ChatSidebarTab` from `./chat-sidebar`
- `src/app/shell/ChatSidebar.recovery.spec.tsx` to import from `./chat-sidebar`
- `src/app/shell/folder-row-layout.spec.tsx` to import `FolderHeaderRow` from `./chat-sidebar`

Verify `node scripts/code-provenance.mjs --fast src/app/shell/chat-sidebar` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `f30d3e44b7` (`--fast`):

| File                            | Not owned | Of lines |
| ------------------------------- | --------: | -------: |
| `src/app/shell/ChatSidebar.tsx` |       539 |    1,567 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling shell modules (`../`):
  - `../ChatModeSwitch` (`CHAT_MODE_LUCIDE_ICONS`, `ChatModeSwitch`, type `ChatSidebarTab`)
  - `../ColumnCollapseButton` (`ColumnCollapseButton`)
  - `../UserStatusBar` (`UserStatusBar`)
  - `../useStartNewChat` (`isNewChatJourneyPending`, `useStartNewChat`)
  - `../chat-sidebar-meta` (`chatRowCharacterNames`, `formatChatLastActive`)
  - `../predictive-chat-preload` (`predictiveChatIntentHandlers`)
  - `../use-predictive-chat-preload` (`usePredictiveChatPreload`)
  - `../chat-sidebar-virtual-list` (`ChatSidebarVirtualList`, `buildChatSidebarListRows`, type `ChatSidebarRowMeasure`)
  - `../ChatSidebarMessageResults` (`ChatSidebarMessageResults`)
  - `../chat-sidebar-batch-actions` (`deleteSingleChatWithConfirmation`, `deleteSelectedChatsSequentially`, `formatDeleteSelectedChatsError`)
  - `../chat-sidebar-rows` (`deriveChatSidebarRows`, type `ChatSidebarRow`, type `ChatSidebarSortOption`)
  - `../chat-sidebar-character-avatars` (`buildChatSidebarCharacterLookup`, type `ChatSidebarCharacterAvatar`)
  - `../chat-sidebar-row-layout` (`CHAT_ROW_TITLE_CLASS_NAME`)
  - `../chat-sidebar-recovery` (`chatSidebarRetryNote`, `getChatSidebarRecovery`, type `ChatSidebarRecovery`, type `ChatSidebarRecoveryActionId`)
- Catalog & engine:
  - `src/features/catalog/chats/sidebar` (`useBulkExportChats`, `useChatSummaries`, `useDeleteChat`, `useDeleteChatGroup`, `useDeleteChats`, `useUpdateChatMetadata`, `confirmChatDeletion`, `useChatFolders`, `useCreateFolder`, `useUpdateFolder`, `useDeleteFolder`, `useReorderFolders`, `useMoveChat`, `MESSAGE_SEARCH_MIN_CHARS`, type `BulkChatExportFormat`)
  - `src/features/catalog/characters/index` (`useChatSurfaceCharacterSummariesByIds`)
  - `src/features/catalog/components/CatalogPanelControls` (`CatalogActionBar`, `CatalogFilterPill`, `CatalogFilterRow`, `CatalogRowActions`, `CatalogSearchStrip`, `TagFilterChip`, `TagFilterClear`, `catalogRowActionsRowProps`, `tagFilterSummary`, type `CatalogRowAction`)
  - `src/features/catalog/lib/tag-filters` (`NO_TAG_FILTERS`, `cycleTagFilter`, `hasTagFilters`, `keepExistingTagFilters`, `matchesTagFilters`, type `TagFilters`)
  - `src/engine/contracts/constants/chat-modes` (`CHAT_MODES`)
  - `src/engine/contracts/types/chat` (type `ChatFolder`)
- Shared stores, APIs & UI:
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/stores/setup-journey.store` (`useSetupJourneyStore`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/stores/message-jump.store` (`useMessageJumpStore`)
  - `src/shared/api/message-search-api` (type `MessageSearchResult`)
  - `src/shared/lib/setup-journey-reveal` (`revealSetupJourney`)
  - `src/shared/lib/app-dialogs` (`showConfirmDialog`)
  - `src/shared/lib/app-close-guard` (`confirmDiscardPendingAppWork`)
  - `src/shared/lib/chat-display` (`parseChatMetadata`, `normalizeChatCharacterIds`)
  - `src/shared/lib/support-report` (`buildSupportReportText`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/status-shapes` (`presenceDotClass`)
  - `src/shared/lib/utils` (`cn`, `copyToClipboard`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/ui/Modal` (`Modal`)
  - `src/shared/components/ModeIcon` (`ModeIcon`)
  - Lazy `src/shared/components/ui/TagInput` (`TagInput`, loaded only when the Edit Tags modal opens)
- External packages: `react`, `sonner` (`toast`), `lucide-react` icons.

## Public Contracts

### `ChatSidebar`

Props:

- `activeTab: ChatSidebarTab`
- `onActiveTabChange: (tab: ChatSidebarTab) => void`
- `onRequestClose: () => void`
- `onCollapse?: () => void` — renders `<ColumnCollapseButton onCollapse={onCollapse} />` in the header when provided.
- `statusInStrip?: boolean` (default `false`) — when `false`, renders `<UserStatusBar variant="sidebar" />` at the bottom.

### Exported Helper Functions & Components

- `runChatSidebarNewChatAction({ mode, isMobile, closeSidebar, startNewChat })`: calls `closeSidebar()` if `isMobile`, then `startNewChat(mode)`.
- `runChatSidebarRevealSetupAction({ isMobile, closeSidebar, revealSetup })`: calls `closeSidebar()` if `isMobile`, then `revealSetup()`.
- `runChatSidebarRecoveryAction(actionId, actions)`: dispatches `actionId` (`"retry" | "create" | "clear-filters" | "connect-server" | "open-connections" | "view-health" | "copy-support-details"`) to the matching callback in `actions` (`retry`, `create`, `clearFilters`, `connectServer`, `openConnections`, `viewHealth`, `copySupportDetails`).
- `ChatSidebarRecoveryView({ recovery, isFetching = false, onAction })`: renders `recovery.title`, `recovery.description`, and primary/optional secondary action buttons (`type="button"`); when `action.id === "retry" && isFetching`, disables the button and shows `"Checking..."`.
- `FolderHeaderRow`:
  - Props: `folder: ChatFolder`, `entriesCount: number`, `style: CSSProperties`, `measure?: ChatSidebarRowMeasure`, `isDropTarget: boolean`, `isFolderDropTarget: boolean`, `draggedChatId: string | null`, `draggedFolderId: string | null`, `onToggleCollapse`, `onRename`, `onDelete`, `onChatDragOver`, `onChatDragLeave`, `onChatDrop`, `onFolderDragStart`, `onFolderDragOver`, `onFolderDrop`, `onFolderDragEnd`.
  - Root element spreads `{...measure}` and `style={style}` so the virtual list measures its real height (verified by `folder-row-layout.spec.tsx`).
  - Drag handle (`.cursor-grab`) must include `shrink-0` and must NOT include `max-md:opacity-100`; folder name `<span>` must include `min-w-0` and `truncate`; count badge `<span>` (when `entriesCount > 0`) must include `shrink-0` (verified by `folder-row-layout.spec.tsx`).
  - Inline rename input on pencil click (`Enter` commits, `Escape` cancels, `onBlur` commits); delete button triggers `onDelete(folder.id)`.
  - Toggle button (`role="button"`, `tabIndex={0}`, `aria-expanded={!folder.collapsed}`, `aria-label="${folder.collapsed ? "Expand" : "Collapse"} folder ${folder.name}"`) toggles collapse on click or `Enter`/`Space`.
  - Handles both folder drag-over/drop (when `draggedFolderId` or `FOLDER_DRAG_MIME` is present) and chat drag-over/drop.

## Header, Action Bar, Search, Filters & Tabs

- Root `<nav data-component="ChatSidebar" aria-label="Chat navigation" className="mari-chat-sidebar flex h-full flex-col">`.
- Header (`mari-sidebar-header`): optional `<ColumnCollapseButton />`, `<h2 className="sr-only">Chats</h2>`, `<ChatModeSwitch activeTab={activeTab} unreadByTab={unreadByTab} onSelect={selectTab} />`, and mobile close button (`md:hidden`, `aria-label="Back to chat"`).
- `selectTab(tab)`: no-op if `tab === activeTab`; otherwise prompts `confirmDiscardPendingAppWork({ purpose: "navigation", title: "Switch chat modes?", confirmLabel: "Switch anyway" })` before calling `onActiveTabChange(tab)`.
- `<CatalogActionBar tone="koi" />`:
  - Primary button: when `newChatJourneyPending` is true, label `"Finish setup"`, icon `ListChecks`, calls `handleRevealSetup`; otherwise label `"New chat" | "New RP" | "New fic" | "New session"` per `activeTab`, calls `handleNewChatFromTab`.
  - Extra action: `"Folder"` (`FolderPlus`) creates next unnamed folder (`"New Folder"`, `"New Folder 2"`, ...).
  - Selection toggle: toggles `multiSelectMode` (disabled while `batchDeleteProgress !== null` or when `!multiSelectMode && displayChats.length === 0`).
- `<CatalogSearchStrip />`:
  - Placeholder `"Search conversations..."` / `"Search roleplays..."` / `"Search fics..."` / `"Search trance sessions..."`.
  - Sort options (`newest`, `oldest`, `name-asc`, `name-desc`) passed unless `showMessageResults` is active.
- Message search scope switch (`messageSearchAvailable = activeTab !== "fanfic" && activeTab !== "trance" && searchQuery.trim().length >= MESSAGE_SEARCH_MIN_CHARS`):
  - Renders `role="tablist" aria-label="Search in"` with `"Chats"` and `"Messages"` tabs.
  - When `"messages"` is active, renders `<ChatSidebarMessageResults />` and hides chat filter pills; clicking a result confirms discard if switching chats, closes open detail panels, sets `internalNavRef.current = true`, sets `activeChatId`, calls `useMessageJumpStore.getState().requestJump(result.chatId, result.messageId)`, closes mobile chat tools, and closes sidebar on `< 768px`.
- `<CatalogFilterRow label="Filter chats">` (hidden when `showMessageResults`):
  - `"All"` and `"Pinned"` pills, plus `"Tags (N)"` pill when `allTags.length > 0` showing `tagFilterSummary(tagFilters)` and expanding `<TagFilterChip />` / `<TagFilterClear />` below.
  - Switching `activeTab` exits multi-select and resets `tagFilters`, `tagsExpanded`, and `pinnedOnly`.
  - Keep `tagFilters` pruned to existing `allTags` via `keepExistingTagFilters`.

## List, Grouping, Unread Hydration & Active-Chat Sync

- Fetch summaries via `useChatSummaries()`, folders via `useChatFolders()`, and character avatars via `useChatSurfaceCharacterSummariesByIds` for all character IDs and `autonomousUnreadCharacterIds` across `chats`.
- Refresh relative timestamps (`now`) every 60 seconds.
- Track `lastActiveChatIdsByGroup` map so collapsed branch groups open the most recently viewed branch.
- Derive display rows with `deriveChatSidebarRows`, split into `pinnedChats`, `folderChatsMap`, and `unfiledChats`, and flatten into virtual rows with `buildChatSidebarListRows` (`includeUnfiledDropZone: unfiledChats.length > 0 || draggedChatId !== null`).
- Hydrate unread counts into `useChatStore.hydrateUnread` from `metadata.autonomousUnreadCount` and `autonomousUnreadCharacterIds`.
- **Active-chat sync effect (`syncRef` + `internalNavRef`):**
  - When `activeChatId` changes (and exists in `chats`), sync `activeTab` to `chat.mode`, clear search/tag/pinned filters unless `internalNavRef.current` was set by a sidebar click, expand `chat.folderId` via `updateFolderMut` if collapsed (waiting until expanded), and scroll `[data-chat-id="${activeChatId}"]` into view after 200ms once both tab and folder are settled.
- **States:**
  - Loading: 3 shimmer bars + `chatSidebarRetryNote(chatsFailureReason)` (`role="status"`) when `chatsFailureCount > 0`.
  - Error: `<ChatSidebarRecoveryView recovery={errorRecovery} isFetching={isFetching} onAction={runRecoveryAction} />`.
  - Empty: mode icon + `<ChatSidebarRecoveryView recovery={emptyRecovery} onAction={runRecoveryAction} />`.
  - Populated: `<ChatSidebarVirtualList />` rendering chat rows, `<FolderHeaderRow />`, section headers (`"Pinned"`, `"Folders (N)"` with create-folder button, and unfiled drop-zone spacer).

## Chat Row Rendering & Actions

- Each row has `data-chat-id={chat.id}`, predictive preload handlers (`predictiveChatIntentHandlers`) when not in multi-select, and `draggable={!multiSelectMode && modeFolders.length > 0}`.
- Shows mode accent bar when active, multi-select checkbox when in multi-select, character avatar(s) (mode icon fallback if 0, single avatar with optional `presenceDotClass` in `conversation` mode if 1, two stacked avatars if 2+), and unread badge (`99+` cap) when `count > 0 && !isActive`.
- Title cell (`role="button"`, `tabIndex={0}`, `data-row-action`, `CHAT_ROW_TITLE_CLASS_NAME`) displays `chat.name` and metadata line (amber star if pinned, branch count pill with `GitBranch` icon if `branchCount > 1`, `formatChatLastActive` + `chatRowCharacterNames`).
- Row actions via `<CatalogRowActions collapseOnPhone />`:
  - **Edit tags** (`Tag`): opens Edit Tags `<Modal>` with lazy `<TagInput separatorPattern={/[,.\n]/} />`, `"Clear"` and `"Save tags"` buttons (`updateChatMetadata`).
  - **Pin / Unpin** (`Star`): toggles `pinned` via `updateChatMetadata`.
  - **Delete** (`Trash2`): if `branchCount > 1 && chat.groupId`, opens Delete Chat `<Modal>` offering `"Delete This Chat Only"` and `"Delete Entire Group"`; otherwise calls `deleteSingleChatWithConfirmation`.

## Drag-and-Drop & Multi-Select Batch Actions

- **Chat drag-and-drop (`application/x-de-koi-chat-id`):** dragging a chat onto a `FolderHeaderRow` or unfiled root zone (`data-chat-folder-root`) moves it via `moveChatMut.mutate({ chatId, folderId })` if its folder changed.
- **Folder drag-and-drop (`application/x-de-koi-folder-id`):** dragging a folder onto another folder (when `modeFolders.length >= 2`) reorders `localFolderOrder` and persists via `reorderFoldersMut.mutate({ mode: activeTab, orderedIds })`.
- **Multi-select footer (`mari-sidebar-footer`):**
  - Shows selection count (`N selected`), `"Select all"`, `"Clear"`, or live deletion progress (`Deleting… X of Y done`, `role="status"`).
  - Buttons (all `type="button"`):
    - **Move** (when `modeFolders.length > 0`): opens Batch Move to Folder `<Modal>` listing `"Unfiled"` and each mode folder.
    - **Export**: toggles menu for `"Transcript JSONL ZIP"` (`jsonl`), `"Text ZIP"` (`text`), `"Native JSON"` (`native`) calling `bulkExportChats.mutateAsync`.
    - **Delete**: guarded by `batchDeleteRunningRef`, confirms via `confirmChatDeletion`, runs `deleteSelectedChatsSequentially`, toasts deleted count or `formatDeleteSelectedChatsError(error)`.
